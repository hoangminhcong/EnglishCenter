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
const schema = 'materials_test_' + randomUUID().replaceAll('-', '');
const path = '/staff/learning/materials';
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

test('material management requires an authenticated staff session', async () => {
  expect(await http(path), 401);
  expect(await http(path, undefined, {}), 401);
  expect(await http(path + '/id', undefined, {}, 'PUT'), 401);
});

test('staff learning materials and public article catalog', { skip: !dbEnabled && 'Set TEST_DATABASE_URL' }, async t => {
  const home = randomUUID(), far = randomUUID(), course = randomUUID();
  const password = 'Material#1357', hash = await hashPassword(password);
  await pool.query(`INSERT INTO branches(id,code,name,short_label,address,district,city,phone)
    VALUES($1,'home','Hà Nội','HN','','','',''),($2,'far','Đà Nẵng','DN','','','','')`, [home, far]);
  await pool.query("INSERT INTO roles(code,name,portal_type) VALUES('ADMIN','Admin','STAFF'),('ACADEMIC','Editor','STAFF')");
  await seedRolePermissions(pool);
  await pool.query(`INSERT INTO role_permissions(role_id,permission_id) SELECT r.id,p.id FROM roles r,permissions p
    WHERE r.code='ACADEMIC' AND p.code IN ('materials.view','materials.create','materials.update')`);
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
  const admin = await staff('admin13', 'ADMIN', 'ALL', home);
  const editor = await staff('editor13', 'ACADEMIC', 'BRANCH', home);
  const other = await staff('other13', 'ADMIN', 'BRANCH', far);
  await pool.query("INSERT INTO course_catalogs(id,code,slug,name,target_score_label,status) VALUES($1,'LR13','lr13','LR','650','ACTIVE')", [course]);
  async function offering(code: string, branch: string) {
    return (await pool.query(`INSERT INTO classes(class_code,class_name,course_id,branch_id,start_date,study_days,start_time,end_time,status)
      VALUES($1,$1,$2,$3,'2025-01-01','Thứ 2','17:00','19:00','OPEN') RETURNING id`, [code, course, branch])).rows[0].id as string;
  }
  const nearClass = await offering('L13A', home), farClass = await offering('L13B', far);
  const media = { id: 'm1', kind: 'document', fileName: 'Grammar.pdf', mimeType: 'application/pdf', url: 'https://files.example.test/grammar.pdf', status: 'ready', sizeBytes: 1024 };
  const draft = {
    code: ' doc-13 ', slug: 'grammar-13', title: 'Grammar', description: 'Luyện đọc', publicCategory: 'listening-reading',
    accessScope: 'public_web', targetRefLabel: 'Ôn TOEIC', format: 'PDF', media, status: 'draft'
  };
  const save = (body: object, token = admin, id?: string) => http(path + (id ? '/' + id : ''), token, body, id ? 'PUT' : 'POST');
  const articles = '/public/articles';

  await t.test('draft persistence, publication, durable attachments and immediate removal', async () => {
    const saved = expect(await save(draft, editor), 201);
    assert.equal(saved.code, 'DOC-13');
    assert.deepEqual(saved.media, media);
    assert.equal(saved.targetRefLabel, draft.targetRefLabel);
    expect(await http(articles + '/' + draft.slug), 404);
    expect(await save({ ...draft, id: randomUUID() }, editor, saved.id), 400);
    expect(await save({ ...draft, status: 'published' }, editor, saved.id), 403);
    for (const attachment of [null, { ...media, status: 'failed' }, { ...media, status: 'temporary' },
      { ...media, url: 'blob:https://staff.example/preview' }, { ...media, url: '//other.test/x' }, { ...media, url: 'javascript:void(0)' }]) {
      expect(await save({ ...draft, status: 'published', media: attachment }, admin, saved.id), 400);
    }
    expect(await save({ ...draft, media: { ...media, status: 'temporary', url: 'blob:local-preview' } }, editor, saved.id));
    assert.equal(expect(await http(path, editor))[0].media.url, '');
    expect(await save({ ...draft, status: 'published' }, admin, saved.id));
    const detail = await http(articles + '/' + draft.slug + '?category=listening-reading');
    assert.equal(detail.cache, 'no-store');
    const article = expect(detail);
    assert.equal(article.attachments[0].url, media.url);
    assert.equal(article.attachments[0].name, media.fileName);
    assert.ok(article.publishedDate);
    assert.equal(article.contentBlocks[0].text, draft.description);
    expect(await http(articles + '/' + draft.slug + '?category=student'), 404);
    expect(await save({ ...draft, status: 'published', title: 'Sửa' }, editor, saved.id), 403);
    expect(await save({ ...draft, status: 'hidden' }, admin, saved.id));
    assert.deepEqual(expect(await http(articles)), []);
    expect(await http(articles + '/' + draft.slug), 404);
    expect(await save({ ...draft, status: 'archived' }, admin, saved.id));
  });

  await t.test('all four audiences, valid references and scopes at source and destination', async () => {
    const body = { ...draft, code: 'S13', slug: 'scope-13', status: 'published' };
    const classDraft = { ...body, accessScope: 'by_class', classId: nearClass, status: 'draft' };
    expect(await save({ ...classDraft, classId: farClass }, editor), 403);
    expect(await save({ ...classDraft, classId: randomUUID() }, editor), 400);
    expect(await save({ ...body, accessScope: 'by_course', courseId: '' }), 400);
    const item = expect(await save(classDraft, editor), 201);
    assert.equal(item.classId, nearClass);
    assert.equal(expect(await http(path, other)).length, 0);
    expect(await save({ ...classDraft, classId: farClass }, editor, item.id), 403);
    expect(await save({ ...classDraft, classId: farClass }, other, item.id), 403);
    for (const [accessScope, refs] of [
      ['by_class', { classId: nearClass }], ['by_course', { courseId: course }], ['all_students', {}]
    ] as const) {
      const updated = expect(await save({ ...body, accessScope, ...refs }, admin, item.id));
      assert.equal(updated.accessScope, accessScope);
      assert.equal(updated.courseId, accessScope === 'by_course' ? course : undefined);
      assert.equal(updated.classId, accessScope === 'by_class' ? nearClass : undefined);
      expect(await http(articles + '/' + body.slug), 404);
      assert.deepEqual(expect(await http(articles)), []);
    }
    expect(await save({ ...body, publicCategory: 'internal-only' }, admin, item.id));
    expect(await http(articles + '/' + body.slug), 404);
    expect(await save(body, admin, item.id));
    assert.equal(expect(await http(articles + '/' + body.slug)).id, item.id);
    expect(await save({ ...classDraft, status: 'published', classId: farClass }, admin, item.id));
    expect(await http(articles + '/' + body.slug), 404);
    assert.ok(!expect(await http(path, editor)).some((row: { id: string }) => row.id === item.id));
    const choices = expect(await http('/staff/training/center-classes', editor));
    assert.ok(choices.some((row: { id: string }) => row.id === nearClass));
    assert.ok(choices.every((row: { branchId: string }) => row.branchId === 'home'));
    assert.ok(expect(await http('/staff/courses/lookup', editor)).some((row: { id: string }) => row.id === course));
    await pool.query("UPDATE classes SET status='CANCELLED' WHERE id=$1", [farClass]);
    expect(await save({ ...classDraft, status: 'hidden', classId: farClass }, admin, item.id));
  });

  await t.test('cross-source article filters, publication order, conflicts and concurrent writers', async () => {
    const news = {
      slug: 'review-13', title: 'Tin', excerpt: 'Ôn thi', category: 'exam-review', thumbnail: '', author: 'Ban biên tập',
      blocks: [{ id: 'p', type: 'paragraph', text: 'Ôn thi' }], status: 'published', publishedDate: '2001-02-01'
    };
    const newsPath = '/staff/cms/news';
    const post = expect(await http(newsPath, admin, news), 201);
    await pool.query('UPDATE news_posts SET is_featured=true WHERE id=$1', [post.id]);
    const shared = { ...draft, code: 'PUBLIC13', slug: 'public-13', status: 'published' };
    expect(await save({ ...shared, slug: news.slug }), 409);
    const saved = expect(await save(shared), 201);
    expect(await http(newsPath, admin, { ...news, slug: shared.slug }), 409);
    const filtered = expect(await http(articles + '?categories=exam-review,listening-reading&limit=1'));
    assert.equal(filtered[0].id, saved.id);
    assert.deepEqual(expect(await http(articles + '?featured=true')).map((a: { id: string }) => a.id), [post.id]);
    assert.deepEqual(expect(await http(articles + '?category=student')), []);
    const racers = await Promise.all([
      save({ ...shared, code: 'RACE13', slug: 'race-13' }),
      http(newsPath, admin, { ...news, slug: 'race-13' })
    ]);
    assert.deepEqual(racers.map(r => r.status).sort(), [201, 409]);
    const byCode = await Promise.all([save({ ...draft, code: 'DUP13', slug: 'dup-one' }), save({ ...draft, code: 'dup13', slug: 'dup-two' })]);
    assert.deepEqual(byCode.map(r => r.status).sort(), [201, 409]);
    expect(await save({ ...shared, status: 'hidden' }, admin, saved.id));
    expect(await http(newsPath, admin, { ...news, slug: shared.slug }), 201);
  });

  await t.test('legacy rows retain their attachment and require an explicit website category', async () => {
    const { rows } = await pool.query(`INSERT INTO learning_materials(code,slug,title,file_type,file_url,file_size_label,status)
      VALUES('OLD13','old-13','Tài liệu cũ','PDF','/files/old.pdf','2 MB','PUBLISHED') RETURNING id`);
    const old = expect(await http(path, admin)).find((row: { id: string }) => row.id === rows[0].id);
    assert.equal(old.media.url, '/files/old.pdf');
    assert.equal(old.publicCategory, 'internal-only');
    expect(await http(articles + '/old-13'), 404);
    expect(await save({ ...old, publicCategory: 'exam-review' }, admin, old.id));
    assert.equal(expect(await http(articles + '/old-13')).attachments[0].fileSize, '2 MB');
  });
});
