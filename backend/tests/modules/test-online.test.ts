import assert from 'node:assert/strict';
import test, { before, after } from 'node:test';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { app } from '../../src/app.ts';
import { pool } from '../../src/config/db.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { hashPassword } from '../../src/shared/utils/crypto.ts';

const dbEnabled = Boolean(process.env.TEST_DATABASE_URL);
const schema = 'test_online_' + randomUUID().replaceAll('-', '');
let base: string, server: Server;
before(async () => {
  if (dbEnabled) {
    process.env.PGOPTIONS = '-c search_path=' + schema;
    await pool.query('CREATE SCHEMA ' + schema);
    assert.equal((await pool.query('SELECT current_schema() AS s')).rows[0].s, schema);
    await runMigrations();
  }
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = 'http://127.0.0.1:' + address.port + '/api/v1';
});
after(async () => {
  if (server?.listening) await new Promise<void>(done => server.close(() => done()));
  try { if (dbEnabled) await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
  finally { await pool.end(); }
});
async function http(path: string, cookie = '', body?: object, method = body ? 'POST' : 'GET') {
  const res = await fetch(base + path, {
    method, headers: { Cookie: cookie, 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
    body: body ? JSON.stringify(body) : undefined
  });
  const json = res.status === 204 ? {} : await res.json();
  return { status: res.status, data: json.data, error: json.error, cookie: res.headers.get('set-cookie') ?? '', cache: res.headers.get('cache-control') };
}
function expect(r: Awaited<ReturnType<typeof http>>, status = 200) {
  assert.equal(r.status, status, JSON.stringify(r.error));
  return r.data;
}
const attempts = '/public/test-attempts', history = '/public/test-history', tests = '/public/tests';
const start = attempts + '/start', resume = attempts + '/in-progress?testSlug=mini';
test('unsigned browser starts with an empty history and input is validated before database access', async () => {
  assert.deepEqual(expect(await http(history)), []);
  assert.equal(expect(await http(resume)), null);
  expect(await http(start, '', { studentId: randomUUID() }), 422);
  expect(await http(history + '?fromDate=2026-02-31'), 422);
  expect(await http(attempts + '/not-a-uuid'), 404);
});

test('TOEIC public catalog, owned attempts, progress, grading and history', { skip: !dbEnabled && 'Set TEST_DATABASE_URL' }, async t => {
  const definition = randomUUID(), scale = randomUUID();
  await pool.query("INSERT INTO score_scale_versions(id,version_code,title,status) VALUES($1,'online','LR','ACTIVE')", [scale]);
  await pool.query(`INSERT INTO test_definitions(id,code,slug,title,difficulty_label,test_type,duration_minutes,status)
    VALUES($1,'MINI','mini','Đề phiên bản A','Khá (650+)','MINI_TEST',15,'PUBLISHED')`, [definition]);
  async function publish(number: number) {
    const version = randomUUID(), conversion = randomUUID();
    const points = [{ rawCorrectCount: 0, listeningScaledScore: 5, readingScaledScore: 5 },
    { rawCorrectCount: 100, listeningScaledScore: number * 100, readingScaledScore: number * 110 }];
    await pool.query(`INSERT INTO toeic_conversion_versions(id,version_code,title,scale_version_id,verified_source,effective_from,conversion_rows,status)
      VALUES($1,$2,'LR',$3,'fixture',current_date,$4,'ARCHIVED')`, [conversion, 'c' + number, scale, JSON.stringify(points)]);
    await pool.query(`INSERT INTO test_versions(id,test_id,version_number,version_code,total_questions,status,published_at,
      conversion_version_id,score_scale_version_id,metadata_snapshot) SELECT $1,id,$2,$3,3,'PUBLISHED',now(),$4,$5,metadata
      FROM test_authoring_definitions WHERE id=$6`, [version, number, 'v' + number, conversion, scale, definition]);
    const ids: { id: string; group: string; a: string; b: string }[] = [];
    for (const n of [1, 5]) {
      const part = randomUUID(), group = randomUUID();
      await pool.query(`INSERT INTO test_parts(id,test_version_id,part_number,section,title,english_title,vietnamese_title)
        VALUES($1,$2,$3,$4,$5,'English','Vietnamese')`, [part, version, n, n === 1 ? 'LISTENING' : 'READING', 'Part ' + n]);
      await pool.query(`INSERT INTO question_groups(id,test_version_id,test_part_id,part_number,audio_url) VALUES($1,$2,$3,$4,$5)`,
        [group, version, part, n, n === 1 ? '/audio.mp3' : null]);
      for (let i = 0; i < (n === 1 ? 1 : 2); i++) {
        const id = randomUUID(), a = randomUUID(), b = randomUUID(), qno = ids.length + 1;
        ids.push({ id, group, a, b });
        await pool.query(`INSERT INTO questions(id,test_version_id,question_group_id,part_number,question_number,content_blocks)
          VALUES($1,$2,$3,$4,$5,$6)`, [id, version, group, n, qno, JSON.stringify([{ id: 'text', type: 'text', content: 'Prompt', answerKey: 'PRIVATE' }])]);
        await pool.query("INSERT INTO question_options(id,question_id,option_label) VALUES($1,$3,'A'),($2,$3,'B')", [a, b, id]);
        await pool.query(`INSERT INTO test_question_answer_keys(question_id,correct_option_id,correct_label,explanation,transcript)
          VALUES($1,$2,$3,'PRIVATE explanation','PRIVATE transcript')`, [id, number === 1 ? a : b, number === 1 ? 'A' : 'B']);
      }
    }
    await pool.query('UPDATE test_definitions SET active_version_number=$2 WHERE id=$1', [definition, number]);
    return { version, ids };
  }
  const a = await publish(1);
  const [listen, read, skip] = a.ids;
  const payload = { testId: a.version, testSlug: 'mini', practiceMode: 'full', selectedParts: [1, 5], selectedDuration: 15 };
  const cookieOf = (header: string) => header.split(';')[0];
  let guest: string, student: string, id: string, path: string, versionB: string, result: object;
  await t.test('catalog and all pre-grading responses omit private keys recursively', async () => {
    for (const url of [tests, tests + '/mini', tests + '/id/' + a.version]) {
      const res = await http(url), data = expect(res);
      assert.equal(res.cache, 'no-store');
      assert.doesNotMatch(JSON.stringify(data), /PRIVATE|correctOptionId|explanation|answerKey|metadata_snapshot|transcript/);
      const test = Array.isArray(data) ? data[0] : data;
      assert.equal(test.id, a.version);
      assert.deepEqual(test.parts.map((p: { questionCount: number }) => p.questionCount), [1, 2]);
      assert.equal(test.parts[0].questionGroups[0].questions[0].id, listen.id);
    }
    expect(await http(start, '', { ...payload, selectedDuration: 1 }), 400);
    expect(await http(start, '', { ...payload, selectedParts: [5] }), 400);
    expect(await http(start, '', { ...payload, testSlug: 'other' }), 400);
    const offered = 'ec_guest_session=' + 'X'.repeat(43);
    const res = await http(start, offered, payload);
    const att = expect(res, 201);
    assert.match(res.cookie, /HttpOnly/);
    assert.match(res.cookie, /SameSite=Lax/);
    guest = cookieOf(res.cookie);
    assert.notEqual(guest, offered);
    id = att.id; path = attempts + '/' + id;
    assert.equal(att.currentStage, 'part_intro');
    assert.equal(att.timerPausedAt, att.startedAt);
    assert.equal(att.studentId, undefined);
    assert.equal(expect(await http(resume, guest)).id, id);
    expect(await http(path + '/result', guest), 404);
    expect(await http(path, offered), 404);
    assert.equal(expect(await http(start, guest, payload), 201).id, id);
  });
  await t.test('student and guest stay isolated even when both cookies are present', async () => {
    const uid = randomUUID(), profile = randomUUID(), branch = randomUUID(), password = 'TestStudent#567';
    await pool.query("INSERT INTO branches(id,code,name,short_label,address,district,city,phone) VALUES($1,'B','B','B','','','','')", [branch]);
    await pool.query("INSERT INTO user_accounts(id,username,email,password_hash,account_type) VALUES($1,'tester','test@example.org',$2,'STUDENT')",
      [uid, await hashPassword(password)]);
    await pool.query("INSERT INTO student_profiles(id,user_id,student_code,full_name,phone,branch_id) VALUES($1,$2,'HS','Tester','0900',$3)", [profile, uid, branch]);
    const login = await http('/auth/login', '', { identifier: 'tester', password });
    expect(login);
    student = cookieOf(login.cookie) + '; ' + guest;
    assert.deepEqual(expect(await http(history, student)), []);
    const both = await Promise.all([http(start, student, payload), http(start, student, payload)]);
    const own = expect(both[0], 201);
    assert.equal(expect(both[1], 201).id, own.id);
    assert.equal(own.studentId, uid);
    assert.equal((await pool.query('SELECT student_id FROM test_attempts WHERE id=$1', [own.id])).rows[0].student_id, profile);
    for (const [url, body, method] of [[path, undefined, 'GET'], [path + '/progress', { currentPartNumber: 5 }, 'PATCH'],
    [path + '/submit', { reason: 'submitted' }, 'POST'], [path + '/discard', {}, 'POST'], [history + '/' + id, undefined, 'GET']] as const) {
      expect(await http(url, student, body, method), 404);
    }
    expect(await http(attempts + '/' + own.id, guest), 404);
    expect(await http(attempts + '/' + own.id + '/discard', student, {}), 204);
  });
  const patch = (body: object) => http(path + '/progress', guest, body, 'PATCH');
  await t.test('server owns the clock, part navigation and listening playback', async () => {
    expect(await patch({ deadlineAt: '2099-01-01' }), 422);
    expect(await patch({ action: 'confirm_part_intro', partNumber: 5 }), 409);
    expect(await patch({ listeningCompleted: true }), 409);
    expect(await patch({ answers: { [listen.id]: listen.a } }), 409);
    await pool.query("UPDATE test_attempts SET timer_paused_at=timer_paused_at-interval '20 seconds' WHERE id=$1", [id]);
    const prior = expect(await http(path, guest));
    const opened = expect(await patch({ action: 'confirm_part_intro', partNumber: 1, firstQuestionId: listen.id }));
    assert.ok(Date.parse(opened.deadlineAt) - Date.parse(prior.deadlineAt) >= 20000);
    assert.equal(opened.timerPausedAt, undefined);
    expect(await patch({ audioGroupId: listen.group, status: 'LOCKED' }), 409);
    assert.equal(expect(await patch({ audioGroupId: listen.group, status: 'PLAYING' })).audioStates[listen.group].status, 'PLAYING');
    expect(await patch({ answers: { [listen.id]: read.a } }), 400);
    expect(await patch({ answers: { [listen.id]: listen.a }, flaggedQuestionIds: [listen.id] }));
    const next = expect(await patch({ audioGroupId: listen.group, status: 'LOCKED' }));
    assert.equal(next.currentPartNumber, 5);
    assert.equal(next.listeningCompleted, true);
    expect(await patch({ audioGroupId: listen.group, status: 'PLAYING' }), 409);
    expect(await patch({ action: 'confirm_part_intro', partNumber: 5, firstQuestionId: read.id }));
    expect(await patch({ answers: { [listen.id]: listen.b } }), 409);
    expect(await patch({ answers: { [read.id]: read.b }, currentQuestionId: read.id }));
    expect(await patch({ currentQuestionId: skip.id, flaggedQuestionIds: [listen.id, skip.id] }));
    const saved = expect(await http(path, guest));
    assert.equal(saved.currentQuestionId, skip.id);
    assert.deepEqual(saved.answers, { [listen.id]: listen.a, [read.id]: read.b });
    assert.deepEqual(saved.flaggedQuestionIds, [listen.id, skip.id]);
    expect(await patch({ flaggedQuestionIds: [randomUUID()] }), 400);
    expect(await http(path + '/submit', guest, { reason: 'expired' }), 409);
  });
  await t.test('publication B never replaces the questions, keys or conversion of an existing attempt', async () => {
    await pool.query("UPDATE test_definitions SET title='Đề phiên bản B' WHERE id=$1", [definition]);
    versionB = (await publish(2)).version;
    assert.equal(expect(await http(tests + '/mini')).id, versionB);
    expect(await http(tests + '/id/' + a.version), 404);
    assert.equal(expect(await http(tests + '/id/' + a.version, guest)).title, 'Đề phiên bản A');
    expect(await http(start, guest, payload), 404);
    const submitted = await Promise.all([http(path + '/submit', guest, { reason: 'submitted' }), http(path + '/submit', guest, { reason: 'submitted' })]);
    const score = expect(submitted[0]);
    assert.deepEqual(expect(submitted[1]), score);
    result = score;
    assert.deepEqual([score.totalQuestions, score.correctCount, score.incorrectCount, score.unansweredCount, score.accuracyPercent], [3, 1, 1, 1, 33]);
    assert.deepEqual([score.convertedListeningScore, score.convertedReadingScore, score.convertedTotalScore], [100, 5, 105]);
    assert.equal(score.reviews[listen.id].isFlagged, true);
    assert.equal(score.reviews[read.id].correctOptionId, read.a);
    assert.equal(score.reviews[skip.id].selectedOptionId, null);
    assert.equal(score.reviews[skip.id].isFlagged, true);
    assert.deepEqual(score.strongParts, [1]);
    assert.deepEqual(score.improvementParts, [5]);
    assert.deepEqual(expect(await http(path + '/result', guest)), result);
    expect(await http(path + '/result', student), 404);
    const detail = expect(await http(history + '/' + id, guest));
    assert.deepEqual(detail.result, result);
    assert.equal(detail.test.id, a.version);
    assert.doesNotMatch(JSON.stringify(detail.test), /PRIVATE/);
  });
  await t.test('a failed result insert rolls back the submission and the same attempt can be retried', async () => {
    const att = expect(await http(start, student, { ...payload, testId: versionB }), 201);
    const url = attempts + '/' + att.id;
    await pool.query('ALTER TABLE test_results ADD CONSTRAINT simulate_result_failure CHECK (total_questions <> 3) NOT VALID');
    try {
      expect(await http(url + '/submit', student, { reason: 'submitted' }), 500);
      assert.equal(expect(await http(url, student)).status, 'in_progress');
      expect(await http(url + '/result', student), 404);
    } finally {
      await pool.query('ALTER TABLE test_results DROP CONSTRAINT simulate_result_failure');
    }
    assert.equal(expect(await http(url + '/submit', student, { reason: 'submitted' })).unansweredCount, 3);
  });
  await t.test('late writes grade saved answers once and history numbers survive filtering', async () => {
    const custom = { ...payload, testId: versionB, practiceMode: 'custom_parts', selectedParts: [5] };
    const att = expect(await http(start, guest, custom), 201), url = attempts + '/' + att.id;
    const reading = expect(await http(tests + '/mini')).parts[1].questionGroups[0].questions;
    expect(await http(url + '/progress', guest, { action: 'confirm_part_intro', partNumber: 5 }, 'PATCH'));
    const writes = await Promise.all(reading.map((q: { id: string; options: { id: string }[] }) =>
      http(url + '/progress', guest, { answers: { [q.id]: q.options[1].id } }, 'PATCH')));
    writes.forEach(r => expect(r));
    await pool.query("UPDATE test_attempts SET deadline_at=now()-interval '1 second' WHERE id=$1", [att.id]);
    const closed = expect(await http(url + '/progress', guest, { answers: { [reading[0].id]: reading[0].options[0].id } }, 'PATCH'));
    assert.equal(closed.status, 'expired');
    const score = expect(await http(url + '/submit', guest, { reason: 'expired' }));
    assert.equal(score.correctCount, 2);
    assert.equal(score.convertedTotalScore, null);
    assert.equal(score.actualDurationSeconds, 900);
    assert.equal(expect(await http(resume, guest)), null);
    const filtered = expect(await http(history + '?status=expired&keyword=phien%20ban', guest));
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].attemptSequenceNumber, 2);
    assert.deepEqual(expect(await http(history + '?toDate=2000-01-01', guest)), []);
    assert.equal(expect(await http(history + '?sortOrder=oldest', guest))[0].attempt.id, id);
    const abandoned = expect(await http(start, guest, custom), 201);
    const discard = attempts + '/' + abandoned.id + '/discard';
    expect(await http(discard, guest, {}), 204);
    expect(await http(discard, guest, {}), 204);
    expect(await http(attempts + '/' + abandoned.id + '/result', guest), 404);
    assert.equal(expect(await http(history + '/' + abandoned.id, guest)).result, null);
    await pool.query("UPDATE test_definitions SET status='HIDDEN' WHERE id=$1", [definition]);
    assert.deepEqual(expect(await http(tests)), []);
    expect(await http(tests + '/id/' + versionB), 404);
    assert.equal(expect(await http(history + '/' + att.id, guest)).test.id, versionB);
  });
});
