import { withoutPermission } from '../helpers/without-permission.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import test, { before, after } from 'node:test';
import { app } from '../../src/app.ts';
import { pool } from '../../src/config/db.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { seedRolePermissions } from '../../src/db/seeds/role-permissions.ts';
import { hashPassword } from '../../src/shared/utils/crypto.ts';

const dbEnabled = Boolean(process.env.TEST_DATABASE_URL);
const schema = 'test_authoring_' + randomUUID().replaceAll('-', '');
const path = '/staff/learning/tests';
let server: Server, base: string;

before(async () => {
  if (dbEnabled) {
    process.env.PGOPTIONS = '-c search_path=' + schema;
    await pool.query('CREATE SCHEMA ' + schema);
    assert.equal((await pool.query('SELECT current_schema() AS name')).rows[0].name, schema);
    await runMigrations();
  }
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  base = 'http://127.0.0.1:' + addr.port + '/api/v1';
});
after(async () => {
  if (server?.listening) await new Promise<void>(done => server.close(() => done()));
  try { if (dbEnabled) await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
  finally { await pool.end(); }
});

async function http(url: string, token?: string, body?: object, method = body ? 'POST' : 'GET') {
  const res = await fetch(base + url, {
    method, headers: {
      'Content-Type': 'application/json', Origin: 'http://localhost:5174',
      ...(token ? { Authorization: 'Bearer ' + token } : {})
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  return { status: res.status, data: json.data, error: json.error, cache: res.headers.get('cache-control') };
}
function expect(res: Awaited<ReturnType<typeof http>>, status = 200) {
  assert.equal(res.status, status, JSON.stringify(res.error));
  return res.data;
}

test('all nine TOEIC authoring routes require authentication', async () => {
  for (const [method, url] of [['GET', ''], ['POST', ''], ['GET', '/id'], ['PUT', '/id'], ['POST', '/id/clone'],
  ['POST', '/id/working-draft'], ['DELETE', '/id/working-draft'], ['PATCH', '/id/status'], ['POST', '/id/publish']]) {
    expect(await http(path + url, undefined, method === 'GET' ? undefined : {}, method), 401);
  }
});

test('TOEIC draft authoring and immutable publication', { skip: !dbEnabled && 'Set TEST_DATABASE_URL' }, async t => {
  const home = randomUUID(), far = randomUUID();
  const password = 'TestAuthor#1357', hash = await hashPassword(password);
  await pool.query(`INSERT INTO branches(id,code,name,short_label,address,district,city,phone)
    VALUES($1,'home','Hà Nội','HN','','','',''),($2,'far','Đà Nẵng','DN','','','','')`, [home, far]);
  await pool.query("INSERT INTO roles(code,name,portal_type) VALUES('ADMIN','Admin','STAFF')");
  await seedRolePermissions(pool);
  async function staff(name: string, role: string, scope: string, branch: string) {
    const id = randomUUID();
    await pool.query("INSERT INTO user_accounts(id,username,email,password_hash,account_type) VALUES($1,$2,$3,$4,'STAFF')",
      [id, name, name + '@example.test', hash]);
    await pool.query(`INSERT INTO employee_profiles(user_id,employee_code,full_name,phone,email,profile_type,branch_id,department_id)
      SELECT $1,$2,$2,'0909000000',$3,'EMPLOYEE',$4,id FROM departments WHERE code='dept-board'`, [id, name, name + '@example.test', branch]);
    await pool.query(`INSERT INTO user_role_assignments(user_id,role_id,scope_type,scope_ids)
      SELECT $1,id,$2,ARRAY[$3::uuid] FROM roles WHERE code=$4`, [id, scope, branch, role]);
    return expect(await http('/auth/login', undefined, { identifier: name, password })).accessToken as string;
  }
  const admin = await staff('admin15', 'ADMIN', 'ALL', home);
  const editor = await staff('editor15', 'ADMIN', 'BRANCH', home);
  const other = await staff('other15', 'ADMIN', 'BRANCH', far);
  const scale = randomUUID(), conversion = randomUUID(), replacement = randomUUID();
  await pool.query("INSERT INTO score_scale_versions(id,version_code,title,status) VALUES($1,'LR-15','LR','ACTIVE')", [scale]);
  async function addConversion(id: string, code: string) {
    await pool.query(`INSERT INTO toeic_conversion_versions(id,version_code,title,scale_version_id,verified_source,effective_from,conversion_rows,status)
      VALUES($1,$2,'LR',$3,'Fixture','2026-01-01',$4,'ACTIVE')`, [id, code, scale, JSON.stringify([{ rawCorrectCount: 0, listeningScaledScore: 5, readingScaledScore: 5 }])]);
  }
  const input = {
    code: ' toeic-15 ', slug: 'toeic-15', title: 'Mini reading', testType: 'Mini Test', difficulty: 'Cơ bản (350+)',
    collectionGroup: '', durationMinutes: 15
  };
  const created = expect(await http(path, editor, input), 201);
  const url = path + '/' + created.id;
  const read = async () => expect(await http(url, editor));
  const save = (data: object, token = editor) => http(url, token, data, 'PUT');
  const publish = (token = admin, extra = {}) => http(url + '/publish', token, { actorLabel: 'Forged', changeNote: 'Reviewed', ...extra });
  const status = (value: string, token = admin) => http(url + '/status', token, { status: value }, 'PATCH');
  const groupId = 'grp-editor', qid = 'question-editor';
  const options = ['A', 'B', 'C', 'D'].map(label => ({ id: 'opt-' + label, label, text: label }));
  const q = { id: qid, partNumber: 5, groupId, questionNumber: 80, displayOrder: 70, questionText: 'First prompt', audioUrl: '', imageUrl: '', options };
  const group = { id: groupId, partNumber: 5, groupTitle: 'Test', passageText: '', audioUrl: '', imageUrl: '', displayOrder: 5, questions: [q] };
  const part = { ...created.parts[4], groups: [group] };
  const keys = { [qid]: { questionId: qid, correctOptionId: 'opt-A', explanation: 'Private A', transcript: 'Private transcript' } };
  const draft = { ...created, parts: [part], answerKeys: keys };
  let versionA: string;

  await t.test('creation, uniqueness, trusted fields and scoped access', async () => {
    assert.equal(created.code, 'TOEIC-15');
    assert.equal(created.scoreScaleVersionCode, 'LR-15');
    assert.equal(created.parts.length, 7);
    assert.equal(created.attemptsCount, 0);
    expect(await http(path, admin, input), 409);
    expect(await http(path, editor, { ...input, code: 'fresh', slug: 'bad/slug' }), 422);
    const guest = await http(path, other);
    assert.deepEqual(expect(guest), []);
    assert.equal(guest.cache, 'no-store');
    expect(await http(url, other), 403);
    expect(await http(url + '/clone', other, {}), 403);
    expect(await save(draft, other), 403);
    expect(await http(url + '/working-draft', other, {}), 403);
    expect(await status('published', other), 403);
    expect(await withoutPermission('tests.publish', () => publish(editor)), 403);
    expect(await withoutPermission('tests.publish', () => status('hidden', editor)), 403);
    expect(await save({ ...draft, id: randomUUID() }), 400);
    expect(await publish(), 400);
    expect(await status('published'), 400);
    const response = expect(await save({ ...draft, attemptsCount: 230, status: 'published', activeVersionNumber: 777, versionHistory: [{ publishedBy: 'Forged' }] }));
    assert.equal(response.forkedNewVersion, false);
    assert.equal(response.saved.status, 'draft');
    assert.deepEqual(response.saved.versionHistory, []);
    assert.equal(response.saved.parts[4].groups[0].questions[0].questionNumber, 1);
    expect(await save(draft), 409);
  });

  await t.test('publication requires valid Parts, stimuli, choice labels, answers and an active conversion', async () => {
    const baseline = await read();
    expect(await save({ ...baseline, parts: [part, part] }), 400);
    expect(await save({ ...baseline, parts: [{ ...part, section: 'listening' }] }), 400);
    expect(await save({ ...baseline, parts: [{ ...part, groups: [{ ...group, questions: [{ ...q, groupId: 'foreign' }] }] }] }), 400);
    expect(await save({ ...baseline, thumbnail: 'blob:temp' }), 422);
    expect(await save({ ...baseline, answerKeys: { stray: keys[qid] } }), 400);
    expect(await save({ ...baseline, answerKeys: { [qid]: { ...keys[qid], correctOptionId: 'not-an-option' } } }), 400);
    const saveAndReject = async (patch: object) => {
      expect(await save({ ...await read(), ...patch }));
      expect(await publish(), 400);
      expect(await status('published'), 400);
      assert.equal((await read()).versionHistory.length, 0);
    };
    await saveAndReject({ parts: [part], answerKeys: {}, testType: 'Mini Test' });
    await saveAndReject({ parts: [part], answerKeys: keys, testType: 'Full Test 7 Parts' });
    await saveAndReject({ testType: 'Mini Test', parts: [{ ...part, groups: [{ ...group, questions: [{ ...q, options: options.slice(0, 3) }] }] }] });
    function moved(n: number) {
      return [{ ...created.parts[n - 1], groups: [{ ...group, partNumber: n, questions: [{ ...q, partNumber: n }] }] }];
    }
    await saveAndReject({ parts: moved(6) });
    await saveAndReject({ parts: moved(3) });
    await saveAndReject({ parts: [{ ...created.parts[0], groups: [{ ...group, partNumber: 1, audioUrl: '/clip.mp3', questions: [{ ...q, partNumber: 1 }] }] }] });
    expect(await save({ ...await read(), parts: [part], answerKeys: keys }));
    expect(await publish(), 409);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM test_versions WHERE test_id=$1', [created.id])).rows[0].n, 0);
    const scaleReady = async () => {
      const { scales } = expect(await http('/staff/config/toeic/lookup', editor));
      return scales.find((item: { id: string }) => item.id === scale)?.publicationReady;
    };
    assert.equal(await scaleReady(), false);
    await addConversion(conversion, 'C-15');
    assert.equal(await scaleReady(), true);
    const initial = await read();
    const sent = await Promise.all([publish(admin, { expectedUpdatedAt: initial.updatedAt }), publish(admin, { expectedUpdatedAt: initial.updatedAt })]);
    assert.deepEqual(sent.map(r => r.status).sort(), [200, 409]);
    const live = await read();
    versionA = live.versionHistory[0].versionId;
    assert.ok(versionA);
    const catalog = expect(await http('/public/tests/id/' + versionA));
    assert.equal(catalog.title, created.title);
    assert.deepEqual(catalog.parts.map((p: { partNumber: number }) => p.partNumber), [5]);
    assert.equal(catalog.parts[0].questionGroups[0].questions[0].questionText, 'First prompt');
    assert.doesNotMatch(JSON.stringify(catalog), /Private transcript|correctOptionId|answerKeys/);
    assert.equal(live.versionHistory[0].publishedBy, 'admin15');
    assert.equal(live.versionHistory[0].totalQuestions, 1);
    assert.equal(live.activeVersionNumber, 1);
    assert.equal(live.workingDraft, undefined);
    assert.deepEqual(live.parts[4].groups[0].questions[0].options, options);
    assert.deepEqual(live.answerKeys, keys);
    assert.equal(expect(await publish()).versionHistory.length, 1);
    const pinned = await pool.query('SELECT metadata_snapshot,conversion_version_id FROM test_versions WHERE id=$1', [versionA]);
    assert.equal(pinned.rows[0].metadata_snapshot.title, created.title);
    assert.equal(pinned.rows[0].conversion_version_id, conversion);
    await pool.query(`INSERT INTO test_attempts(test_id,test_version_id,selected_duration_minutes,deadline_at)
      VALUES($1,$2,15,now()+interval '15 minutes')`, [created.id, versionA]);
  });

  await t.test('a working draft isolates metadata, question text and answer changes until publication', async () => {
    const response = expect(await save({
      ...await read(), title: 'Pending title', slug: 'pending', parts: [{
        ...part, groups: [{
          ...group,
          questions: [{ ...q, questionText: 'Second prompt' }]
        }]
      }], answerKeys: { [qid]: { ...keys[qid], correctOptionId: 'opt-B' } }
    }));
    assert.equal(response.forkedNewVersion, true);
    const saved = response.saved;
    assert.equal(saved.parts[4].groups[0].questions[0].questionText, 'First prompt');
    assert.equal(saved.answerKeys[qid].correctOptionId, 'opt-A');
    assert.equal(saved.workingDraft.answerKeys[qid].correctOptionId, 'opt-B');
    assert.equal(saved.attemptsCount, 1);
    assert.equal(saved.workingDraft.versionNumber, 2);
    assert.equal(expect(await http(url + '/working-draft', editor, {})).updatedAt, saved.updatedAt);
    expect(await http(path, admin, { ...input, code: 'new-code', slug: 'pending' }), 409);
    const catalog = (await pool.query('SELECT title,slug FROM test_definitions WHERE id=$1', [created.id])).rows[0];
    assert.deepEqual(catalog, { title: created.title, slug: created.slug });
    const copy = expect(await http(url + '/clone', editor, {}), 201);
    const copiedGroup = copy.parts[4].groups[0], copiedQ = copiedGroup.questions[0];
    assert.notEqual(copiedGroup.id, groupId);
    assert.equal(copiedQ.groupId, copiedGroup.id);
    assert.notEqual(copiedQ.id, qid);
    assert.equal(copiedQ.questionText, 'Second prompt');
    assert.equal(copy.answerKeys[copiedQ.id].correctOptionId, copiedQ.options[1].id);
    assert.ok(copiedQ.options.every((o: { id: string }) => !options.some(old => old.id === o.id)));
    assert.deepEqual(copy.versionHistory, []);
    assert.equal(copy.status, 'draft');
    assert.equal(copy.attemptsCount, 0);
    expect(await status('hidden'));
    const shown = expect(await status('published'));
    assert.equal(shown.versionHistory.length, 1);
    assert.equal(shown.workingDraft.versionNumber, 2);
    assert.equal(shown.answerKeys[qid].correctOptionId, 'opt-A');
    const discarded = expect(await http(url + '/working-draft', editor, undefined, 'DELETE'));
    assert.equal(discarded.workingDraft, undefined);
    assert.equal(discarded.title, created.title);
    assert.equal(discarded.slug, created.slug);
    assert.deepEqual(discarded.answerKeys, keys);
    const forked = expect(await http(url + '/working-draft', editor, {}));
    assert.deepEqual(forked.workingDraft.answerKeys, keys);
    expect(await save({ ...forked, title: 'Second edition', parts: [part], answerKeys: { [qid]: { ...keys[qid], correctOptionId: 'opt-C' } } }));
    await pool.query("UPDATE toeic_conversion_versions SET status='ARCHIVED' WHERE id=$1", [conversion]);
    await addConversion(replacement, 'C-16');
    const second = expect(await publish());
    assert.deepEqual(second.versionHistory.map((v: { versionNumber: number }) => v.versionNumber), [2, 1]);
    assert.equal(second.answerKeys[qid].correctOptionId, 'opt-C');
    const stored = await pool.query(`SELECT v.id,v.metadata_snapshot->>'title' AS title,v.conversion_version_id,k.correct_label,q.id AS question_id
      FROM test_versions v JOIN questions q ON q.test_version_id=v.id JOIN test_question_answer_keys k ON k.question_id=q.id
      WHERE v.test_id=$1 ORDER BY v.version_number`, [created.id]);
    assert.deepEqual(stored.rows.map(r => [r.title, r.conversion_version_id, r.correct_label]), [[created.title, conversion, 'A'], ['Second edition', replacement, 'C']]);
    assert.notEqual(stored.rows[0].question_id, stored.rows[1].question_id);
    assert.equal((await pool.query('SELECT test_version_id FROM test_attempts WHERE test_id=$1', [created.id])).rows[0].test_version_id, versionA);
  });

  await t.test('the status endpoint can publish a verified initial draft and concurrent names remain unique', async () => {
    const copies = await Promise.all([http(path, editor, { ...input, code: 'unique', slug: 'unique' }), http(path, editor, { ...input, code: 'unique', slug: 'unique' })]);
    assert.deepEqual(copies.map(r => r.status).sort(), [201, 409]);
    const another = copies.find(r => r.status === 201)!.data;
    const otherUrl = path + '/' + another.id;
    expect(await http(otherUrl, editor, { ...another, parts: [part], answerKeys: keys }, 'PUT'));
    const first = expect(await http(otherUrl + '/status', admin, { status: 'published' }, 'PATCH'));
    assert.equal(first.versionHistory.length, 1);
    assert.equal(first.versionHistory[0].scoreScaleVersionCode, 'LR-15');
  });

  await t.test('an entire 200-question exam publishes with stable numbering and correct private keys', async () => {
    const full = expect(await http(path, editor, { ...input, code: 'FULL', slug: 'full', testType: 'Full Test 7 Parts' }), 201);
    const answerKeys: Record<string, object> = {};
    const counts = [6, 25, 39, 30, 30, 16, 54];
    const parts = full.parts.map((p: typeof part, index: number) => {
      const n = index + 1;
      const groups = Array.from({ length: counts[index]! }, (_, i) => {
        const id = 'p' + n + '-' + i, groupId = 'g-' + id;
        const options = (n === 2 ? ['A', 'B', 'C'] : ['A', 'B', 'C', 'D']).map(label => ({ id: id + label, label, text: n < 3 ? '' : label }));
        answerKeys[id] = { questionId: id, correctOptionId: id + 'B', explanation: '' };
        return {
          ...group, id: groupId, partNumber: n, passageText: n >= 6 ? 'Reading passage' : '', audioUrl: n <= 4 ? '/audio/clip.mp3' : '',
          questions: [{ ...q, id, groupId, partNumber: n, imageUrl: n === 1 ? '/images/photo.jpg' : '', options }]
        };
      });
      return { ...p, groups };
    });
    const fullUrl = path + '/' + full.id;
    expect(await http(fullUrl, editor, { ...full, parts, answerKeys }, 'PUT'));
    const result = expect(await http(fullUrl + '/publish', admin, { actorLabel: 'ignored', changeNote: 'Full exam' }));
    const snapshot = result.versionHistory[0];
    assert.equal(snapshot.totalQuestions, 200);
    const count = await pool.query(`SELECT count(*)::int AS total,min(question_number) AS first,max(question_number) AS last
      FROM questions q JOIN test_question_answer_keys k ON k.question_id=q.id JOIN question_options o ON o.id=k.correct_option_id
      WHERE q.test_version_id=$1 AND o.question_id=q.id AND o.option_label='B'`, [snapshot.versionId]);
    assert.deepEqual(count.rows[0], { total: 200, first: 1, last: 200 });
    assert.equal(result.parts[1].groups[0].questions[0].options.length, 3);
  });

  await t.test('a legacy draft remains editable with missing parts, no author and an existing version number', async () => {
    const id = randomUUID();
    await pool.query(`INSERT INTO test_definitions(id,code,slug,title,difficulty_label,test_type,score_scale_version_id)
      VALUES($1,'LEGACY','legacy','Legacy',$2,'MINI_TEST',$3)`, [id, input.difficulty, scale]);
    const version = await pool.query("INSERT INTO test_versions(test_id,version_number,version_code) VALUES($1,1,'legacy-v1') RETURNING id", [id]);
    const legacyUrl = path + '/' + id;
    expect(await http(legacyUrl, editor), 403);
    const legacy = expect(await http(legacyUrl, admin));
    assert.equal(legacy.parts.length, 7);
    expect(await http(legacyUrl, admin, { ...legacy, parts: [part], answerKeys: keys }, 'PUT'));
    const live = expect(await http(legacyUrl + '/publish', admin, { actorLabel: 'ignored', changeNote: 'Publish legacy' }));
    assert.equal(live.activeVersionNumber, 2);
    assert.deepEqual(live.answerKeys, keys);
    assert.equal((await pool.query('SELECT status FROM test_versions WHERE id=$1', [version.rows[0].id])).rows[0].status, 'DRAFT');
  });

  await t.test('draft, edit and clone use database-generated identifiers', async () => {
    const draft = expect(await http(path, editor, { ...input, title: 'Đề nghe', code: undefined, slug: undefined }), 201);
    assert.match(draft.code, /^DE-\d+$/);
    assert.equal(draft.slug, 'de-nghe-' + draft.code.toLowerCase());
    const draftUrl = path + '/' + draft.id;
    expect(await http(draftUrl, editor, { ...draft, title: 'Đề nghe mới', code: undefined, slug: undefined }, 'PUT'));
    const updated = expect(await http(draftUrl, editor));
    assert.equal(updated.code, draft.code);
    assert.equal(updated.slug, draft.slug);
    const clone = expect(await http(draftUrl + '/clone', editor, {}), 201);
    assert.match(clone.code, /^DE-\d+$/);
    assert.notEqual(clone.code, draft.code);
    assert.notEqual(clone.slug, draft.slug);
  });

});
