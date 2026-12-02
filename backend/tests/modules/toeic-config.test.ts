import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import test, { after, before } from 'node:test';
import { app } from '../../src/app.ts';
import { pool } from '../../src/config/db.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { seedRolePermissions } from '../../src/db/seeds/role-permissions.ts';
import { convertScores, getActiveConversion } from '../../src/modules/toeic-config/toeic-config.service.ts';
import { hashPassword } from '../../src/shared/utils/crypto.ts';

const schema = 'toeic_test_' + randomUUID().replaceAll('-', '');
const path = '/staff/config/toeic';
const hasDb = Boolean(process.env.TEST_DATABASE_URL);
const userId = randomUUID();
let server: Server;
let base: string;

before(async () => {
  if (hasDb) {
    // Activations archive the previous global version. Isolate this catalog from other test data.
    process.env.PGOPTIONS = '-c search_path=' + schema;
    await pool.query('CREATE SCHEMA ' + schema);
    assert.equal((await pool.query('SELECT current_schema() AS name')).rows[0].name, schema);
    await runMigrations();
  }
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/v1`;
});

after(async () => {
  if (server?.listening) await new Promise<void>(resolve => server.close(() => resolve()));
  try {
    if (hasDb) await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
  } finally {
    await pool.end();
  }
});

async function request(url: string, method = 'GET', body?: object, token?: string) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5174',
      ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json();
  return { status: res.status, data: json.data, error: json.error };
}

test('all TOEIC configuration routes require authentication', async () => {
  for (const [method, suffix] of [
    ['GET', '/scales'], ['POST', '/scales'], ['POST', '/scales/id/activate'],
    ['GET', '/conversions'], ['POST', '/conversions'], ['POST', '/conversions/id/activate'],
    ['GET', '/milestones'], ['POST', '/milestones'], ['PUT', '/milestones/id'], ['GET', '/lookup'],
  ]) {
    assert.equal((await request(path + suffix, method)).status, 401);
  }
});

test('TOEIC configuration API and historical scoring', { skip: !hasDb && 'Set TEST_DATABASE_URL' }, async t => {
  const password = 'ToeicConfig#123';
  const branchId = randomUUID();
  const courseId = randomUUID();
  await pool.query(`INSERT INTO roles (code,name,portal_type)
    VALUES ('ADMIN','Admin','STAFF')`);
  await seedRolePermissions(pool);
  await pool.query(`INSERT INTO branches (id,code,name,short_label,address,district,city,phone)
    VALUES ($1,'home','Home','Home','HCM','','','0900000000')`, [branchId]);
  await pool.query(`INSERT INTO user_accounts (id,username,email,password_hash,account_type,provisioning_method)
    VALUES ($1,'config.tester','config@example.test',$2,'STAFF','TEMPORARY_PASSWORD')`, [userId, await hashPassword(password)]);
  await pool.query(`INSERT INTO employee_profiles (user_id,employee_code,full_name,phone,email,profile_type,branch_id,department_id)
    SELECT $1,'tester','Config Tester','0900000000','config@example.test','EMPLOYEE',$2,id FROM departments WHERE code='dept-board'`,
    [userId, branchId]);
  await pool.query(`INSERT INTO user_role_assignments (user_id,role_id,scope_type) SELECT $1,id,'ALL' FROM roles WHERE code='ADMIN'`, [userId]);
  await pool.query(`INSERT INTO course_catalogs (id,code,slug,name,target_score_label) VALUES ($1,'LR','lr','Listening & Reading','600+')`, [courseId]);

  const login = await request('/auth/login', 'POST', { identifier: 'config.tester', password });
  assert.equal(login.status, 200);
  const api = (suffix: string, method = 'GET', body?: object) => request(path + suffix, method, body, login.data.accessToken);
  const starterMilestones = (await api('/milestones')).data;
  const starterOptions = (await api('/lookup')).data.milestones;
  await t.test('new catalogs expose the course outcome targets as active choices', () => {
    assert.deepEqual(starterMilestones.map((m: { label: string }) => m.label), ['350+ TOEIC','450+ TOEIC','700+ TOEIC']);
    assert.deepEqual(starterOptions.map((m: { minScore: number }) => m.minScore), [350,450,700]);
    assert.ok(starterMilestones.every((m: { isActive: boolean; maxScore: number }) => m.isActive && m.maxScore === 990));
  });
  const scale = { versionCode: 'lr-1', name: 'Listening & Reading', effectiveFrom: '2026-01-01', effectiveTo: null,
    listeningMin: 5, listeningMax: 495, readingMin: 5, readingMax: 495, totalMin: 10, totalMax: 990,
    speakingMin: 0, speakingMax: 200, writingMin: 0, writingMax: 200, verifiedSource: 'Test reference', changeReason: '' };
  const saved = await api('/scales', 'POST', { ...scale, status: 'active', createdByUserId: randomUUID() });
  assert.equal(saved.status, 201);
  const scaleId = saved.data.id;
  const table = { versionCode: 'table-1', title: 'LC/RC', scaleVersionId: scaleId, effectiveFrom: '2026-01-01',
    status: 'draft', verifiedSourceUrlOrCitation: 'Test reference', rows: [
      { correctCountLabel: '0+', listeningScaledScore: 5, readingScaledScore: 5 },
      { rawCorrectCount: 90, correctCountLabel: '90+', listeningScaledScore: 495, readingScaledScore: 485 },
      { rawCorrectCount: 60, correctCountLabel: '60+', listeningScaledScore: 310, readingScaledScore: 300 },
    ] };
  const milestone = { code: 'ms600', label: '600+', minScore: 600, maxScore: 990, description: 'Outcome',
    applicabilityScope: 'new_enrollments_only', linkedCourseIds: [courseId], isActive: true };

  await t.test('scale drafts validate dates, preserve server identity and serialize competing activations', async () => {
    assert.deepEqual(saved.data, { ...scale, versionCode: 'LR-1', status: 'draft', id: scaleId, updatedAt: saved.data.updatedAt });
    assert.equal((await pool.query('SELECT created_by_user_id FROM score_scale_versions WHERE id=$1', [scaleId])).rows[0].created_by_user_id, userId);
    assert.equal((await api('/scales', 'POST', scale)).status, 409);
    for (const invalid of [{ effectiveTo: '2025-12-31' }, { effectiveFrom: '2026-02-29' }, { readingMax: 0 }, { verifiedSource: ' ' }]) {
      assert.equal((await api('/scales', 'POST', { ...scale, ...invalid })).status, 422);
    }
    const second = await api('/scales', 'POST', { ...scale, versionCode: 'lr-2' });
    const activate = (id: string) => api('/scales/' + id + '/activate', 'POST');
    assert.equal((await activate('missing')).status, 404);
    const responses = await Promise.all([activate(scaleId), activate(second.data.id)]);
    for (const res of responses) {
      assert.equal(res.status, 200);
      assert.equal(res.data.filter((s: {status: string}) => s.status === 'active').length, 1);
    }
    await activate(scaleId);
    const versions = (await api('/scales')).data;
    assert.equal(versions.find((s: {id: string}) => s.id === scaleId).status, 'active');
    assert.equal(versions.find((s: {id: string}) => s.id === second.data.id).status, 'archived');
  });

  await t.test('verified tables enforce thresholds and referenced scale, and pinned historical results remain reproducible', async () => {
    assert.equal((await api('/conversions', 'POST', { ...table, scaleVersionId: 'missing' })).status, 404);
    for (const invalid of [{ rows: [] }, { verifiedSourceUrlOrCitation: '' },
      { rows: [{ ...table.rows[0], listeningScaledScore: 496 }] }, { rows: [{ ...table.rows[0], readingScaledScore: 11 }] },
      { rows: [table.rows[0], { ...table.rows[1], rawCorrectCount: 0 }] }]) {
      assert.equal((await api('/conversions', 'POST', { ...table, ...invalid })).status, 422);
    }
    const first = await api('/conversions', 'POST', table);
    assert.equal(first.status, 201);
    assert.deepEqual(first.data.rows, table.rows);
    const section = (correct: number, total = 100) => ({ correct, total });
    await assert.rejects(convertScores(first.data.id, section(50), section(50)), { statusCode: 404 });
    const activate = (id: string) => api('/conversions/' + id + '/activate', 'POST');
    assert.equal((await activate(first.data.id)).status, 200);
    const testId = randomUUID();
    await pool.query(`INSERT INTO test_definitions (id,code,slug,title,difficulty_label)
      VALUES ($1,'LR','lr','Reading and Listening','Standard')`, [testId]);
    await pool.query(`INSERT INTO test_versions (test_id,version_number,version_code,status,score_scale_version_id,conversion_version_id)
      VALUES ($1,1,'V1','PUBLISHED',$2,$3)`, [testId, scaleId, await getActiveConversion(scaleId)]);
    const expected = { scaleVersionId: scaleId, conversionVersionId: first.data.id, listeningScore: 495, readingScore: 300, totalScore: 795 };
    assert.deepEqual(await convertScores(first.data.id, section(90), section(89)), expected);
    assert.deepEqual(await convertScores(first.data.id, section(9, 10), section(6, 10)), expected);
    assert.equal((await convertScores(first.data.id, section(0), section(100))).totalScore, 490);
    await assert.rejects(convertScores(first.data.id, section(101), section(0)), { statusCode: 400 });
    await assert.rejects(convertScores(first.data.id, section(0, 0), section(0)), { statusCode: 400 });
    const second = await api('/conversions', 'POST', { ...table, versionCode: 'table-2', status: 'active',
      rows: [{ ...table.rows[0], listeningScaledScore: 50, readingScaledScore: 40 }] });
    assert.equal(second.status, 201);
    assert.equal(await getActiveConversion(scaleId), second.data.id);
    const published = (await pool.query('SELECT conversion_version_id FROM test_versions WHERE test_id=$1', [testId])).rows[0];
    assert.deepEqual(await convertScores(published.conversion_version_id, section(90), section(89)), expected);
    assert.equal((await convertScores(second.data.id, section(90), section(89))).totalScore, 90);
    assert.equal((await api('/conversions', 'POST', { ...table, status: 'active' })).status, 409);
    assert.equal(await getActiveConversion(scaleId), second.data.id);
    assert.equal((await activate('missing')).status, 404);
    const transitions = await Promise.all([activate(first.data.id), activate(second.data.id)]);
    assert.deepEqual(transitions.map(r => r.status), [200, 200]);
    const tables = (await api('/conversions')).data;
    assert.equal(tables.filter((row: {status: string}) => row.status === 'active').length, 1);
  });

  await t.test('milestone links and revisions change atomically and survive invalid replacements', async () => {
    const first = await api('/milestones', 'POST', milestone);
    assert.equal(first.status, 201);
    const id = first.data.id;
    const detail = '/milestones/' + id;
    assert.deepEqual(first.data.linkedCourseIds, [courseId]);
    assert.equal((await api('/milestones', 'POST', milestone)).status, 409);
    assert.equal((await api(detail, 'PUT', { ...milestone, id: 'missing' })).status, 400);
    assert.equal((await api(detail, 'PUT', { ...milestone, maxScore: 500 })).status, 422);
    assert.equal((await api(detail, 'PUT', { ...milestone, linkedCourseIds: ['missing'] })).status, 404);
    assert.deepEqual((await api('/milestones')).data, [first.data, ...starterMilestones]);
    const updated = await api(detail, 'PUT', { ...milestone, id, minScore: 650,
      applicabilityScope: 'new_courses_only', linkedCourseIds: [], isActive: false });
    assert.equal(updated.status, 200);
    assert.deepEqual(updated.data.linkedCourseIds, []);
    const retry = await api(detail, 'PUT', updated.data);
    assert.deepEqual(retry.data, updated.data);
    const history = await pool.query('SELECT version_number, definition FROM toeic_milestone_history WHERE milestone_id=$1', [id]);
    assert.equal(history.rows.length, 1);
    assert.equal(history.rows[0].version_number, 1);
    assert.deepEqual(history.rows[0].definition.linkedCourseIds, [courseId]);
    assert.equal(history.rows[0].definition.minScore, 600);
    assert.equal((await pool.query('SELECT milestone_id FROM course_catalogs WHERE id=$1', [courseId])).rows[0].milestone_id, null);
    assert.deepEqual((await api('/lookup')).data.milestones, starterOptions);
    assert.equal((await api(detail, 'PUT', milestone)).status, 200);
  });

  await t.test('Scoped administrators read active options and only global administrators can manage or activate versions', async () => {
    await pool.query(`DELETE FROM role_permissions WHERE role_id=(SELECT id FROM roles WHERE code='ADMIN')
      AND permission_id=(SELECT id FROM permissions WHERE code='toeic_config.activate')`);
    assert.equal((await api('/conversions', 'POST', { ...table, versionCode: 'denied', status: 'active' })).status, 403);
    assert.equal((await api('/scales/' + scaleId + '/activate', 'POST')).status, 403);
    assert.equal((await api('/conversions', 'POST', { ...table, versionCode: 'draft-ok' })).status, 201);
    for (const [role, scope, lookupStatus] of [
      ['ADMIN', 'BRANCH', 200], ['ADMIN', 'OWN', 200],
    ] as const) {
      await pool.query(`UPDATE user_role_assignments SET role_id=(SELECT id FROM roles WHERE code=$1), scope_type=$2 WHERE user_id=$3`,
        [role, scope, userId]);
      assert.equal((await api('/scales')).status, 403);
      assert.equal((await api('/milestones', 'POST', milestone)).status, 403);
      const options = await api('/lookup');
      assert.equal(options.status, lookupStatus);
      if (options.status === 200) {
        assert.equal(options.data.scales.length, 1);
        assert.equal(options.data.scales[0].id, scaleId);
        assert.deepEqual(options.data.milestones.map((m: {code: string}) => m.code), [...starterOptions.map((m: {code: string}) => m.code), 'MS600']);
        assert.ok(!('verifiedSource' in options.data.scales[0]));
      }
    }
  });
});
