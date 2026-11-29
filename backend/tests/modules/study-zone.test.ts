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
const schema = 'study_zone_test_' + randomUUID().replaceAll('-', '');
const staffPath = '/staff/learning/study-zone';
const publicPath = '/public/study-zone';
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

test('all authoring routes require authentication', async () => {
  for (const [method, path] of [
    ['GET', '/categories'], ['PUT', '/categories/grammar'], ['GET', '/topics'], ['POST', '/topics'],
    ['PUT', '/topics/id'], ['GET', '/exercises'], ['GET', '/exercises/id'], ['POST', '/exercises'], ['PUT', '/exercises/id'],
  ] as const) {
    expect(await http(staffPath + path, undefined, method === 'GET' ? undefined : {}, method), 401);
  }
});

test('Study Zone publication, scoped authoring and server-side grading', { skip: !dbEnabled && 'Set TEST_DATABASE_URL' }, async t => {
  const home = randomUUID(), far = randomUUID();
  const password = 'StudyZone#1357', hash = await hashPassword(password);
  await pool.query(`INSERT INTO branches(id,code,name,short_label,address,district,city,phone)
    VALUES($1,'home','Hà Nội','HN','','','',''),($2,'far','Đà Nẵng','DN','','','','')`, [home, far]);
  await pool.query("INSERT INTO roles(code,name,portal_type) VALUES('ADMIN','Admin','STAFF'),('ACADEMIC','Editor','STAFF')");
  await seedRolePermissions(pool);
  await pool.query(`INSERT INTO role_permissions(role_id,permission_id) SELECT r.id,p.id FROM roles r,permissions p
    WHERE r.code='ACADEMIC' AND p.code IN ('study_zone.view','study_zone.create','study_zone.update')`);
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
  const admin = await staff('admin14', 'ADMIN', 'ALL', home);
  const editor = await staff('editor14', 'ACADEMIC', 'BRANCH', home);
  const other = await staff('other14', 'ADMIN', 'BRANCH', far);
  const topics = staffPath + '/topics', exercises = staffPath + '/exercises';
  const publicTopics = publicPath + '/topics';
  const level = 'Cơ bản (350+)';
  const topic = { category: 'grammar', slug: 'verbs', title: 'Động từ', level, shortDescription: '', orderNumber: 2, isPublished: false };
  const parent = expect(await http(topics, editor, topic), 201);
  const distant = expect(await http(topics, other, { ...topic, slug: 'outside' }), 201);
  const draft = {
    topicId: parent.id, topicTitle: 'Untrusted', category: topic.category, title: 'Bài 1', subtitle: 'Part 5', level,
    code: ' sz-01 ', slug: 'sz-01', description: '', durationMinutes: 10, instructions: '', status: 'draft', questions: [], answerKeys: {},
  };
  const created = expect(await http(exercises, editor, draft), 201);
  const managed = exercises + '/' + created.id, practice = publicPath + '/exercises/' + created.id;
  const update = (body: object, token = admin) => http(managed, token, body, 'PUT');
  const submit = (answers: Record<string, string>, extra = {}, token?: string) =>
    http(practice + '/submit', token, { exerciseId: created.id, durationSeconds: 70, answers, ...extra });
  const questions = [3, 1, 2].map(n => ({
    id: 'szq-' + n, displayOrder: n, questionText: 'Choose ' + n, audioUrl: '', imageUrl: '',
    options: [{ id: n + 'a', label: 'A', text: 'Go' }, { id: n + 'b', label: 'B', text: 'Went' }],
  }));
  const keys = Object.fromEntries(questions.map(q => [q.id, {
    questionId: q.id, correctOptionId: q.options[0]!.id, explanation: 'Lời giải riêng', audioTranscript: 'Transcript riêng',
  }]));
  const published = { ...draft, questions, answerKeys: keys, status: 'published' };
  const meta = { name: 'Ngữ pháp', description: 'Mô tả mới', isActive: true };
  const categoryPath = staffPath + '/categories/grammar';

  await t.test('drafts, publication grants and scope on both ends of an exercise move', async () => {
    assert.equal(created.code, 'SZ-01');
    assert.equal(created.topicTitle, topic.title);
    assert.deepEqual(created.questions, []);
    assert.deepEqual(expect(await http(publicTopics)), []);
    expect(await http(practice), 404);
    expect(await submit({}), 404);
    assert.deepEqual(expect(await http(topics, editor)).map((row: { id: string }) => row.id), [parent.id]);
    assert.deepEqual(expect(await http(exercises, other)), []);
    assert.equal(expect(await http(managed, editor)).id, created.id);
    expect(await http(managed, other), 403);
    expect(await update({ ...draft, topicId: distant.id }, editor), 403);
    expect(await update({ ...draft, topicId: distant.id }, other), 403);
    expect(await http(topics + '/' + parent.id, editor, { ...topic, isPublished: true }, 'PUT'), 403);
    expect(await http(topics + '/' + parent.id, other, topic, 'PUT'), 403);
    expect(await update(published, editor), 403);
    expect(await http(topics, admin, topic), 409);
    expect(await http(exercises, admin, draft), 409);
    expect(await update({ ...draft, id: distant.id }), 400);
    expect(await update({ ...draft, category: 'listening' }), 400);
    expect(await update({ ...draft, topicId: 'missing' }), 400);
    const categories = expect(await http(staffPath + '/categories', editor));
    assert.deepEqual(categories.map((row: { slug: string }) => row.slug), ['grammar', 'vocabulary', 'listening']);
    assert.equal(categories[0].topicsCount, 1);
    assert.equal(categories[0].exercisesCount, 1);
    expect(await http(categoryPath, editor, meta, 'PUT'), 403);
    assert.equal(expect(await http(categoryPath, admin, meta, 'PUT'))[0].name, meta.name);
    expect(await http(publicTopics + '?category=other'), 422);
  });

  await t.test('publication validates keys, durable media, options and listening content', async () => {
    const first = questions[0]!;
    expect(await update({ ...published, questions: [], answerKeys: {} }), 400);
    expect(await update({ ...published, answerKeys: {} }), 400);
    expect(await update({ ...published, answerKeys: { ...keys, alien: keys[first.id] } }), 400);
    expect(await update({ ...published, questions: [...questions, first] }), 400);
    expect(await update({ ...published, questions: [{ ...first, imageUrl: 'blob:preview' }, ...questions.slice(1)] }), 422);
    expect(await update({ ...published, questions: [{ ...first, options: first.options.slice(0, 1) }, ...questions.slice(1)] }), 400);
    assert.deepEqual(expect(await http(managed, admin)).questions, []);
    const listening = expect(await http(topics, admin, { ...topic, category: 'listening', slug: 'listening', isPublished: true }), 201);
    const audioExercise = { ...published, code: 'LS01', slug: 'ls01', topicId: listening.id, category: 'listening' };
    expect(await http(exercises, admin, audioExercise), 400);
    expect(await http(exercises, admin, { ...audioExercise, questions: questions.map(q => ({ ...q, audioUrl: '/media/clip.mp3' })) }), 201);
    expect(await update(published));
    expect(await http(practice), 404);
    expect(await http(topics + '/' + parent.id, admin, { ...topic, isPublished: true }, 'PUT'));
    expect(await http(topics + '/' + parent.id, admin, { ...topic, isPublished: true, category: 'listening' }, 'PUT'), 409);
    expect(await update({ ...published, status: 'draft' }, editor), 403);
  });

  await t.test('public projections retain ordered media and omit answer material at every level', async () => {
    await pool.query(`UPDATE study_zone_questions SET content_blocks=$2, options=jsonb_set(options,'{0}',options->0 || $3::jsonb)
      WHERE exercise_id=$1 AND client_id='szq-1'`, [created.id,
    JSON.stringify([{ id: 'passage', type: 'text', content: 'Read this', explanation: 'secret' }]),
    { imageUrl: '/media/go.png', correctOptionId: 'secret' }]);
    await pool.query(`WITH sub AS (INSERT INTO study_zone_sub_topics(topic_id,title) VALUES($1,'Thì') RETURNING id)
      UPDATE study_zone_exercises SET sub_topic_id=sub.id FROM sub WHERE study_zone_exercises.id=$2`, [parent.id, created.id]);
    const list = expect(await http(publicTopics + '?category=grammar'));
    assert.equal(list.length, 1);
    assert.equal(list[0].exercises[0].questionCount, 3);
    assert.equal(list[0].subTopics[0].exercises[0].id, created.id);
    const response = await http(practice);
    assert.equal(response.cache, 'no-store');
    const data = expect(response);
    assert.deepEqual(data.questions.map((q: { id: string }) => q.id), ['szq-1', 'szq-2', 'szq-3']);
    assert.deepEqual(data.questions[0].content, [{ id: 'passage', type: 'text', content: 'Read this' }]);
    assert.equal(data.questions[0].options[0].imageUrl, '/media/go.png');
    assert.equal(data.questions[0].questionType, 'single_choice');
    assert.doesNotMatch(JSON.stringify([data, list]), /answerKeys|correctOptionId|explanation|audioTranscript|secret|Lời giải riêng/);
  });

  await t.test('grading validates submitted references, preserves skipped answers and records the verified actor', async () => {
    expect(await submit({ alien: '1a' }), 400);
    expect(await submit({ 'szq-1': '2a' }), 400);
    expect(await submit({}, { exerciseId: distant.id }), 400);
    expect(await submit({}, { durationSeconds: -1 }), 422);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM study_zone_attempts')).rows[0].n, 0);
    const result = expect(await submit({ 'szq-1': '1a', 'szq-2': '2b' }, { userId: randomUUID(), scoreTen: 10 }));
    assert.deepEqual([result.totalQuestions, result.answeredCount, result.correctCount, result.incorrectCount, result.unansweredCount,
    result.accuracyPercent, result.scoreTen, result.durationSeconds], [3, 2, 1, 1, 1, 33, 3.3, 70]);
    assert.ok(Date.parse(result.submittedAt));
    assert.deepEqual(result.reviews['szq-3'], { ...keys['szq-3'], selectedOptionId: null, isCorrect: false });
    const attempt = await pool.query('SELECT user_id,reviews FROM study_zone_attempts WHERE id=$1', [result.attemptId]);
    assert.equal(attempt.rows[0].user_id, null);
    assert.deepEqual(attempt.rows[0].reviews, result.reviews);
    const blank = expect(await submit({}, {}, editor));
    assert.equal(blank.unansweredCount, 3);
    assert.equal(blank.incorrectCount, 0);
    const actor = await pool.query('SELECT username FROM user_accounts u JOIN study_zone_attempts a ON a.user_id=u.id WHERE a.id=$1', [blank.attemptId]);
    assert.equal(actor.rows[0].username, 'editor14');
    const oldRevision = expect(await http(practice)).revision;
    const first = questions[0]!;
    expect(await update({ ...published, questions: [first], answerKeys: { [first.id]: keys[first.id] } }));
    expect(await submit({}, { revision: oldRevision }), 409);
    const next = expect(await http(practice));
    assert.notEqual(next.revision, oldRevision);
    assert.equal(expect(await submit({ [first.id]: first.options[0]!.id }, { revision: next.revision })).scoreTen, 10);
    const history = await pool.query('SELECT reviews FROM study_zone_attempts WHERE id=$1', [result.attemptId]);
    assert.deepEqual(history.rows[0].reviews, result.reviews);
    const removed = await pool.query('SELECT count(*)::int AS n FROM study_zone_questions WHERE exercise_id=$1 AND NOT is_active', [created.id]);
    assert.equal(removed.rows[0].n, 2);
  });

  await t.test('withdrawals at each level immediately close the exercise and submission', async () => {
    expect(await http(categoryPath, admin, { ...meta, isActive: false }, 'PUT'));
    assert.deepEqual(expect(await http(publicTopics + '?category=grammar')), []);
    expect(await http(practice), 404);
    expect(await submit({}), 404);
    expect(await http(categoryPath, admin, meta, 'PUT'));
    expect(await http(topics + '/' + parent.id, admin, topic, 'PUT'));
    expect(await submit({}), 404);
    expect(await http(topics + '/' + parent.id, admin, { ...topic, isPublished: true }, 'PUT'));
    expect(await update({ ...published, status: 'hidden' }));
    expect(await http(practice), 404);
    assert.deepEqual(expect(await http(publicTopics + '?category=grammar'))[0].exercises, []);
    expect(await update(published));
    await pool.query(`UPDATE study_zone_answer_keys SET is_active=false WHERE question_id IN
      (SELECT id FROM study_zone_questions WHERE exercise_id=$1 AND client_id='szq-2')`, [created.id]);
    expect(await submit({}), 409);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM study_zone_attempts')).rows[0].n, 3);
  });

  await t.test('the editor can save a legacy exercise without replacing its question IDs or media', async () => {
    const legacyId = randomUUID(), questionId = randomUUID();
    const content = [{ id: 'audio', type: 'audio', url: '/media/intro.mp3' }];
    const options = [{ id: 'yes', label: 'A', text: 'Yes', imageUrl: '/media/yes.png' }, { id: 'no', label: 'B', text: 'No' }];
    await pool.query(`INSERT INTO study_zone_exercises(id,topic_id,title,level_label,status)
      VALUES($1,$2,'Legacy',$3,'PUBLISHED')`, [legacyId, parent.id, level]);
    await pool.query(`INSERT INTO study_zone_questions(id,exercise_id,question_text,content_blocks,options)
      VALUES($1,$2,'Legacy prompt',$3,$4)`, [questionId, legacyId, JSON.stringify(content), JSON.stringify(options)]);
    await pool.query("INSERT INTO study_zone_answer_keys(question_id,correct_option_id) VALUES($1,'yes')", [questionId]);
    const path = exercises + '/' + legacyId;
    const stored = expect(await http(path, admin));
    assert.equal(stored.durationMinutes, 0);
    assert.equal(stored.questions[0].id, questionId);
    expect(await http(path, admin, { ...stored, title: 'Revised' }, 'PUT'));
    const detail = expect(await http(publicPath + '/exercises/' + legacyId));
    assert.equal(detail.questions[0].id, questionId);
    assert.equal(detail.questions[0].options[0].imageUrl, options[0]!.imageUrl);
    assert.deepEqual(detail.questions[0].content, content);
    assert.equal(Object.hasOwn(detail, 'durationMinutes'), false);
  });
});
