import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import test, { after, before } from 'node:test';
import { app } from '../../src/app.ts';
import { pool } from '../../src/config/db.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { seedRolePermissions } from '../../src/db/seeds/role-permissions.ts';
import { hashPassword } from '../../src/shared/utils/crypto.ts';

const schema = 'cms_test_' + randomUUID().replaceAll('-', '');
const enabled = Boolean(process.env.TEST_DATABASE_URL);
const root = '/staff/cms';
let server: Server, base: string;
before(async () => {
  if (enabled) {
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
  try { if (enabled) await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); } finally { await pool.end(); }
});
async function api(path: string, token?: string, body?: object, client = false, method = body ? 'POST' : 'GET') {
  const res = await fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json', Origin: 'http://localhost:' + (client ? '5173' : '5174'),
      ...(token ? { Authorization: 'Bearer ' + token } : {})
    }, ...(body ? { body: JSON.stringify(body) } : {})
  });
  const json = res.status === 204 ? {} : await res.json();
  return { status: res.status, data: json.data, error: json.error };
}
function expect(res: Awaited<ReturnType<typeof api>>, status = 200) {
  assert.equal(res.status, status, JSON.stringify(res.error));
  return res.data;
}

test('CMS routes require staff authentication', async () => {
  for (const part of ['news', 'jobs', 'achievements', 'center-info']) expect(await api(root + '/' + part), 401);
  for (const part of ['news', 'jobs', 'achievements']) {
    expect(await api(root + '/' + part, undefined, {}), 401);
    expect(await api(root + '/' + part + '/id', undefined, {}, false, 'PUT'), 401);
  }
  expect(await api(root + '/center-info', undefined, {}, false, 'PUT'), 401);
  expect(await api(root + '/achievements/id/revoke-consent', undefined, {}), 401);
});
test('public catalog and CMS lifecycle through HTTP', { skip: !enabled && 'Set TEST_DATABASE_URL' }, async t => {
  const password = 'LocalCms#123', hash = await hashPassword(password), branch = randomUUID(), far = randomUUID(), course = randomUUID();
  await pool.query(`INSERT INTO branches(id,code,name,short_label,address,district,city,phone) VALUES
    ($1,'hn','Hà Nội','HN','','','',''),($2,'dn','Đà Nẵng','DN','','','','')`, [branch, far]);
  await pool.query("INSERT INTO roles(code,name,portal_type) VALUES('ADMIN','Quản trị','STAFF'),('ACADEMIC','Biên tập','STAFF')");
  await seedRolePermissions(pool);
  await pool.query(`INSERT INTO role_permissions(role_id,permission_id) SELECT r.id,p.id FROM roles r,permissions p WHERE r.code='ACADEMIC'
    AND p.code=ANY($1::text[])`, [['news.view', 'news.create', 'news.update', 'jobs.view', 'jobs.create', 'jobs.update', 'achievements.view', 'achievements.create', 'achievements.update', 'center_info.view', 'center_info.update']]);
  async function staff(name: string, role: string, scope: string, location: string) {
    const user = randomUUID();
    await pool.query("INSERT INTO user_accounts(id,username,email,password_hash,account_type) VALUES($1,$2,$3,$4,'STAFF')", [user, name, name + '@example.test', hash]);
    await pool.query(`INSERT INTO employee_profiles(user_id,employee_code,full_name,phone,email,profile_type,branch_id,department_id)
      SELECT $1,$2,$2,'0909000000',$3,'EMPLOYEE',$4,id FROM departments WHERE code='dept-board'`, [user, name, name + '@example.test', location]);
    await pool.query(`INSERT INTO user_role_assignments(user_id,role_id,scope_type,scope_ids) SELECT $1,id,$2,ARRAY[$3::uuid] FROM roles WHERE code=$4`, [user, scope, location, role]);
    return expect(await api('/auth/login', undefined, { identifier: name, password })).accessToken as string;
  }
  const admin = await staff('admin12', 'ADMIN', 'ALL', branch), editor = await staff('editor12', 'ACADEMIC', 'BRANCH', branch), outside = await staff('outside12', 'ADMIN', 'BRANCH', far);
  await pool.query("INSERT INTO course_catalogs(id,code,slug,name,target_score_label,status) VALUES($1,'CMS12','cms12','TOEIC 650','650','ACTIVE')", [course]);
  const save = (part: string, body: object, id?: string, token = admin) => api(root + '/' + part + (id ? '/' + id : ''), token, body, false, id ? 'PUT' : 'POST');
  const pub = (url: string) => api('/public/' + url);
  await t.test('center singleton seeds the public contact and attributes edits to the server identity', async () => {
    const initial = expect(await api(root + '/center-info', editor));
    assert.ok(initial.workingHours[0].id);
    assert.equal(initial.name, 'English Center');
    const form = { ...initial, name: 'Trung tâm TOEIC', hotline: '+84 912 345 678', updatedBy: 'Giả mạo', social: { ...initial.social, youtube: '' } };
    expect(await api(root + '/center-info', editor, form, false, 'PUT'), 403);
    const managed = expect(await api(root + '/center-info', admin, form, false, 'PUT'));
    assert.equal(managed.updatedBy, 'admin12');
    const publicInfo = expect(await pub('center-info'));
    assert.equal(publicInfo.name, form.name);
    assert.equal(publicInfo.hotlineHref, 'tel:+84912345678');
    assert.equal(publicInfo.updatedBy, undefined);
    assert.ok(publicInfo.workingHours[0].hours.includes(initial.workingHours[0].time));
  });
  await t.test('news scheduling, branch access, persistent media and publication permissions', async () => {
    const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jcfoAAAAASUVORK5CYII=';
    const n = {
      slug: 'tin-thu', title: 'Tin trung tâm', excerpt: 'Bản tin', category: 'exam-review', thumbnail: image, author: 'Ban biên tập',
      blocks: [{ id: 'p', type: 'paragraph', text: 'Nội dung' }, { id: 'list', type: 'list', items: ['Một', 'Hai'] }], status: 'draft', publishedDate: '2000-01-01'
    };
    expect(await save('news', { ...n, thumbnail: 'blob:http://localhost/test' }), 422);
    expect(await save('news', { ...n, excerpt: 'x'.repeat(1024 * 1024) }), 413);
    expect(await save('news', { ...n, blocks: [{ id: 'x', type: 'link', label: 'bad', href: 'javascript:void(0)' }] }), 422);
    expect(await save('news', { ...n, status: 'published' }, undefined, editor), 403);
    const draft = expect(await save('news', n, undefined, editor), 201);
    expect(await pub('news/' + draft.id), 404);
    expect(await save('news', { ...n, id: randomUUID() }, draft.id), 400);
    expect(await save('news', n, draft.id, outside), 403);
    assert.deepEqual(expect(await api(root + '/news', outside)), []);
    expect(await save('news', { ...n, status: 'scheduled' }, draft.id), 400);
    expect(await save('news', { ...n, status: 'scheduled', publishedDate: '2099-01-02' }, draft.id));
    assert.deepEqual(expect(await pub('news')), []);
    await pool.query("UPDATE news_posts SET published_date=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date WHERE id=$1", [draft.id]);
    const article = expect(await pub('articles/tin-thu?category=exam-review'));
    assert.equal(article.thumbnail, image);
    assert.equal(article.contentBlocks.length, 2);
    expect(await pub('articles/tin-thu?category=student'), 404);
    const visible = expect(await pub('news/' + draft.id));
    assert.deepEqual(visible.content, ['Nội dung', 'Một', 'Hai']);
    assert.equal(visible.status, 'published');
    expect(await save('news', { ...n, status: 'published' }, draft.id, editor), 403);
    expect(await save('news', { ...n, status: 'hidden' }, draft.id));
    expect(await pub('news/' + draft.id), 404);
    expect(await pub('articles/tin-thu'), 404);
    const studentStory = { ...n, slug: 'cau-chuyen-hoc-vien', category: 'student', status: 'published' };
    const studentPost = expect(await save('news', studentStory), 201);
    const studentArticle = expect(await pub('articles/' + studentStory.slug + '?category=student'));
    assert.equal(studentArticle.id, studentPost.id);
    assert.equal(studentArticle.thumbnail, image);
    assert.equal(studentArticle.thumbnailOnly, true);
    assert.ok(expect(await pub('articles?category=student')).some((post: any) => post.id === studentPost.id));
    assert.deepEqual(expect(await pub('news')), []);
    expect(await save('news', { ...studentStory, status: 'hidden' }, studentPost.id));
    expect(await pub('articles/' + studentStory.slug + '?category=student'), 404);
    const pair = await Promise.all([save('news', { ...n, slug: 'race' }), save('news', { ...n, slug: 'race' })]);
    assert.deepEqual(pair.map(r => r.status).sort(), [201, 409]);
  });
  await t.test('careers expose all four job types, enforce branch and compute Vietnamese deadlines', async () => {
    const day = (await pool.query("SELECT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS day")).rows[0].day;
    const job = {
      slug: 'tuyen-dung', title: 'Trợ giảng', excerpt: 'Vị trí mới', position: 'Trợ giảng', type: 'Thực tập', quantity: 2,
      branchId: 'hn', branchLabel: 'Sai tên', salary: 'Thỏa thuận', deadline: day, applicationEmail: 'hr@example.test', image: '/images/job.png',
      description: ['Hỗ trợ lớp'], requirements: ['TOEIC'], benefits: ['Đào tạo'], status: 'published'
    };
    expect(await save('jobs', { ...job, status: 'draft', branchId: 'dn' }, undefined, editor), 403);
    expect(await save('jobs', { ...job, branchId: 'unknown' }), 400);
    const draft = expect(await save('jobs', { ...job, status: 'draft' }, undefined, editor), 201);
    expect(await pub('careers/' + draft.id), 404);
    expect(await save('jobs', job, draft.id, editor), 403);
    const saved = expect(await save('jobs', job, draft.id));
    assert.equal(saved.branchLabel, 'Hà Nội');
    assert.equal(saved.quantity, 2);
    const types = ['Toàn thời gian', 'Bán thời gian', 'Thực tập', 'Cộng tác viên'];
    for (const [i, type] of types.entries()) {
      if (type !== job.type) expect(await save('jobs', { ...job, type, slug: 'job-' + i }), 201);
    }
    assert.deepEqual(expect(await pub('careers')).map((j: any) => j.type).sort(), [...types].sort());
    const publicJob = expect(await pub('careers/' + draft.id));
    assert.equal(publicJob.status, 'published');
    assert.equal(publicJob.location, 'Hà Nội');
    assert.equal(publicJob.applicationEmail, job.applicationEmail);
    const undated = expect(await save('jobs', { ...job, slug: 'job-no-deadline', deadline: '' }), 201);
    assert.equal(undated.deadline, '');
    const publicUndated = expect(await pub('careers/' + undated.id));
    assert.equal(publicUndated.status, 'published');
    assert.equal(publicUndated.deadline, '');
    expect(await save('jobs', { ...job, deadline: '2000-01-01' }, draft.id));
    assert.equal(expect(await pub('careers/' + draft.id)).status, 'closed');
    expect(await save('jobs', { ...job, status: 'archived' }, draft.id));
    expect(await pub('careers/' + draft.id), 404);
  });
  await t.test('honors and article projections share consent, safe identity, revocation and audit', async () => {
    const original = 'Nguyễn Văn Học';
    const a = {
      slug: 'nguyen-van-hoc-850', studentFullName: original, anonymizeName: true, courseId: course, courseName: 'Giả mạo',
      examYear: 2025, listeningScore: 450, readingScore: 400, totalScore: 1, certificateImageUrl: 'https://example.test/nguyen-van-hoc.jpg',
      shareQuote: 'Nguyễn Văn học cảm ơn thầy cô.', publicConsentGranted: false, consentNote: '', status: 'draft', publishedDate: '2025-05-01'
    };
    expect(await save('achievements', { ...a, status: 'published' }), 400);
    expect(await save('achievements', { ...a, courseId: randomUUID() }), 400);
    expect(await save('achievements', { ...a, listeningScore: 451 }), 422);
    const draft = expect(await save('achievements', a, undefined, editor), 201);
    assert.equal(draft.totalScore, 850);
    assert.deepEqual(expect(await pub('achievements')), []);
    const authorized = { ...a, status: 'published', publicConsentGranted: true, consentNote: 'Có phiếu đồng ý' };
    expect(await save('achievements', authorized, draft.id, editor), 403);
    const published = expect(await save('achievements', { ...authorized, updatedAt: draft.updatedAt }, draft.id));
    const honor = expect(await pub('achievements'))[0];
    assert.equal(honor.courseName, 'TOEIC 650');
    assert.equal(honor.displayStudentName, 'Nguyễn V. H.');
    assert.equal(honor.certificateImageUrl, undefined);
    assert.equal(honor.shareQuote, 'Nguyễn V. H. cảm ơn thầy cô.');
    assert.ok(!JSON.stringify(honor).includes(original));
    assert.ok(!honor.slug.includes(a.slug));
    const listed = expect(await pub('articles?category=student&categories=student,exam-review&featured=false&limit=1'));
    assert.equal(listed[0].slug, honor.slug);
    assert.equal(expect(await pub('articles/' + honor.slug)).id, draft.id);
    expect(await pub('articles/' + a.slug), 404);
    assert.deepEqual(expect(await pub('articles?featured=true')), []);
    expect(await pub('articles?limit=-1'), 422);
    const path = root + '/achievements/' + draft.id + '/revoke-consent';
    expect(await api(path, editor, { reasonNote: 'Thu hồi' }), 403);
    expect(await api(path, outside, { reasonNote: 'Thu hồi' }), 403);
    const pair = await Promise.all([api(path, admin, { reasonNote: 'Học viên rút đồng ý' }), api(path, admin, { reasonNote: 'Học viên rút đồng ý' })]);
    for (const r of pair) { const revoked = expect(r); assert.equal(revoked.publicConsentGranted, false); assert.equal(revoked.status, 'hidden'); }
    expect(await save('achievements', published, draft.id), 409);
    assert.equal((await pool.query('SELECT id FROM achievement_consent_events WHERE achievement_id=$1 AND NOT granted', [draft.id])).rowCount, 1);
    assert.deepEqual(expect(await pub('achievements')), []);
    assert.deepEqual(expect(await pub('articles?category=student')), []);
    expect(await pub('articles/' + honor.slug), 404);
    const current = expect(await api(root + '/achievements', admin))[0];
    expect(await save('achievements', { ...authorized, consentNote: 'Phiếu xác nhận mới', updatedAt: current.updatedAt }, draft.id));
    assert.equal(expect(await pub('articles/' + honor.slug)).id, draft.id);
  });
});
