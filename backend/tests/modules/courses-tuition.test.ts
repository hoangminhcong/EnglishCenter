import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import test, { after, before } from 'node:test';
import { app } from '../../src/app.ts';
import { inTransaction, pool } from '../../src/config/db.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { seedRolePermissions } from '../../src/db/seeds/role-permissions.ts';
import { hashPassword } from '../../src/shared/utils/crypto.ts';
import { save as saveCourse } from '../../src/modules/courses/courses.service.ts';

let server: Server;
let base: string;
const courses = '/staff/courses';
const publicCourses = '/public/courses';
const combos = '/staff/course-combos';
const policies = '/staff/tuition-policies';

before(async () => {
  if (process.env.TEST_DATABASE_URL) await runMigrations();
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/v1`;
});

after(async () => {
  if (server?.listening) await new Promise<void>(resolve => server.close(() => resolve()));
  await pool.end();
});

async function request(path: string, method = 'GET', body?: object, token?: string) {
  const res = await fetch(base + path, {
    method, headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5174',
      ...(token ? {Authorization: 'Bearer ' + token} : {}) },
    ...(body ? {body: JSON.stringify(body)} : {}),
  });
  const json = await res.json();
  return { status: res.status, data: json.data, error: json.error };
}

test('staff catalog routes require a session and featured accepts literal booleans', async () => {
  for (const path of [courses, policies]) {
    for (const [method, suffix] of [['GET',''], ['GET','/lookup'], ['POST',''], ['PUT','/id'], ['PATCH','/id/status']]) {
      assert.equal((await request(path + suffix, method)).status, 401);
    }
  }
  for (const [method, path] of [['GET', combos], ['GET', combos + '/id'], ['POST', combos], ['PUT', combos + '/id']]) {
    assert.equal((await request(path, method)).status, 401);
  }
  const invalid = await request(publicCourses + '?featured=yes');
  assert.equal(invalid.status, 422);
  assert.equal(invalid.error.details[0].field, 'featured');
});

test('course publication, effective pricing and shared lookups use the same catalog', {
  skip: !process.env.TEST_DATABASE_URL && 'Set TEST_DATABASE_URL to run PostgreSQL integration tests',
}, async t => {
  const key = randomUUID().slice(0,8);
  const userId = randomUUID();
  const branch = randomUUID();
  const milestone = randomUUID();
  const username = 'catalog.' + key;
  const password = 'CatalogTest!123';
  const hash = await hashPassword(password);
  await inTransaction(async db => {
    await db.query(`INSERT INTO roles (code,name,portal_type)
      SELECT value,value,'STAFF' FROM unnest(ARRAY['ADMIN','SALES','ACADEMIC','ACCOUNTANT','TEACHER']) value
      ON CONFLICT (code) DO NOTHING`);
    await seedRolePermissions(db);
    await db.query(`INSERT INTO branches (id,code,name,short_label,address,district,city,phone)
      VALUES ($1,$2,'Home','Home','HN','','','0900000000')`, [branch, 'catalog-'+key]);
    await db.query(`INSERT INTO user_accounts (id,username,email,password_hash,account_type,provisioning_method)
      VALUES ($1,$2,$3,$4,'STAFF','TEMPORARY_PASSWORD')`, [userId,username,username+'@example.test',hash]);
    await db.query(`INSERT INTO employee_profiles (user_id,employee_code,full_name,phone,email,profile_type,branch_id,department_id)
      SELECT $1,$2,'Catalog Tester','0900000000',$3,'EMPLOYEE',$4,id FROM departments WHERE code='dept-board'`,
      [userId,key,username+'@example.test',branch]);
    await db.query(`INSERT INTO user_role_assignments (user_id,role_id,scope_type) SELECT $1,id,'ALL' FROM roles WHERE code='ADMIN'`, [userId]);
    await db.query(`INSERT INTO toeic_milestones (id,code,label,target_score) VALUES ($1,$2,'700+',700)`, [milestone,key]);
  });
  const course = { slug:'toeic-'+key, code:'ec-'+key, name:'TOEIC', scheduleTitle:'TOEIC', scheduleSubtitle:'',
    milestoneId:milestone, targetScoreLabel:'700+', level:'B2', duration:'3 tháng', sessionsCount:24, listedTuitionVnd:3000000,
    shortDescription:'Khóa TOEIC', description:'Ôn thi TOEIC', highlights:['Luyện nghe'], thumbnail:'/course.jpg',
    status:'draft' as const, isFeatured:true };
  try {
    const login = await request('/auth/login','POST',{identifier:username,password});
    assert.equal(login.status, 200);
    assert.equal(login.data.outcome, 'AUTHENTICATED');
    const api = (path: string, method = 'GET', body?: object) => request(path, method, body, login.data.accessToken);
    const created = await api(courses,'POST',course);
    assert.equal(created.status, 201);
    const courseId: string = created.data.id;
    const detail = courses + '/' + courseId;
    const page = publicCourses + '/' + course.slug;
    const refIds = (items: Array<{id:string}>) => items.map(item => item.id);
    const policy = { policyCode:'cs-'+key, courseId, courseName:'Untrusted', listedTuitionVnd:101,
      discountProgramName:'Ưu đãi', discountPercent:50, discountFixedVnd:1,
      effectiveFrom:'2000-01-01', effectiveTo:null, status:'active', applicabilityNote:'Đóng trọn gói',
      changeReason:'Giá ban đầu', changedBy:'Untrusted', netTuitionVnd:999999 };
    await t.test('combo templates persist ordered courses and independent prices across edits', async () => {
      const second = await api(courses, 'POST', { ...course, code: 'combo-' + key, slug: 'combo-' + key, minEntryScore: 350 });
      assert.equal(second.status, 201);
      const ids = [courseId, second.data.id];
      const input = { name: 'Combo A ' + key, tuitionVnd: 3686000, isActive: true, courseIds: ids };
      const other = { ...input, name: 'Combo B ' + key, tuitionVnd: 5000000 };
      const a = await api(combos, 'POST', input);
      const b = await api(combos, 'POST', other);
      assert.equal(a.status, 201);
      assert.equal(b.status, 201);
      const url = combos + '/' + a.data.id;
      assert.deepEqual(a.data.items.map((item: { position: number }) => item.position), [1, 2]);
      assert.equal(a.data.items[1].minEntryScore, 350);
      assert.equal((await api(combos, 'POST', { ...input, name: input.name.toUpperCase() })).status, 409);
      for (const invalid of [{ courseIds: [] }, { courseIds: [courseId] }, { courseIds: [courseId, courseId] },
        { tuitionVnd: -1 }, { tuitionVnd: 1.5 }, { name: ' ' }]) {
        assert.equal((await api(url, 'PUT', { ...input, ...invalid })).status, 422);
      }
      assert.equal((await api(url, 'PUT', { ...input, tuitionVnd: 0, courseIds: [courseId, randomUUID()] })).status, 400);
      assert.deepEqual((await api(url)).data, a.data);
      const changed = { ...input, tuitionVnd: 0, isActive: false, courseIds: [...ids].reverse() };
      const updated = await api(url, 'PUT', changed);
      assert.equal(updated.status, 200);
      assert.equal(updated.data.isActive, false);
      assert.equal(updated.data.tuitionVnd, 0);
      assert.deepEqual(updated.data.items.map((item: { courseId: string }) => item.courseId), changed.courseIds);
      assert.ok(refIds((await api(combos)).data).includes(a.data.id));
      assert.deepEqual((await api(url)).data, updated.data);
      assert.deepEqual((await api(combos + '/' + b.data.id)).data, b.data);
      assert.equal((await api(combos + '/' + randomUUID())).status, 404);
    });
    await t.test('staff can create, update and reload independent TOEIC thresholds', async () => {
      assert.equal(created.data.minEntryScore, null);
      assert.equal(created.data.passingScore, null);
      const another = await api(courses, 'POST', { ...course, code: 'new-' + key, slug: 'new-' + key,
        minEntryScore: 0, passingScore: 990 });
      assert.equal(another.status, 201);
      assert.equal(another.data.minEntryScore, 0);
      assert.equal(another.data.passingScore, 990);

      const saved = await api(detail, 'PUT', { ...course, minEntryScore: 350, passingScore: 600 });
      assert.equal(saved.status, 200);
      assert.equal(saved.data.minEntryScore, 350);
      assert.equal(saved.data.passingScore, 600);
      const legacyEdit = await api(detail, 'PUT', course);
      assert.equal(legacyEdit.status, 200);
      const rows = await api(courses);
      const reloaded = rows.data.find((item: {id: string}) => item.id === courseId);
      assert.equal(reloaded.minEntryScore, 350);
      assert.equal(reloaded.passingScore, 600);
      for (const invalid of [{ minEntryScore: -1 }, { passingScore: 991 }, { minEntryScore: 1.5 }, { passingScore: '600' }]) {
        assert.equal((await api(detail, 'PUT', { ...course, ...invalid })).status, 422);
        assert.equal((await api(courses, 'POST', { ...course, ...invalid })).status, 422);
      }
      const cleared = await api(detail, 'PUT', { ...course, minEntryScore: null });
      assert.equal(cleared.status, 200);
      assert.equal(cleared.data.minEntryScore, null);
      assert.equal(cleared.data.passingScore, 600);
    });
    await t.test('public listing and slug detail share visibility, order, alias fields and CMS content', async () => {
      assert.equal(created.data.code, course.code.toUpperCase());
      assert.equal((await request(page)).status, 404);
      assert.equal((await api(courses,'POST',course)).status, 409);
      assert.equal((await api(detail,'PUT',{...course,id:'different'})).status, 400);
      assert.equal((await api(detail,'PUT',{...course,milestoneId:'missing'})).status, 404);
      assert.equal((await api(detail,'PUT',{...course,sessionsCount:0})).status, 422);
      await assert.rejects(saveCourse(courseId,{...course,status:'active'},false), {statusCode:403});
      await pool.query(`UPDATE course_catalogs SET introduction=$2 WHERE id=$1`, [courseId,{paragraphs:['Hello']}]);
      assert.equal((await api(detail,'PUT',{...course,id:courseId,status:'active'})).status, 200);
      assert.ok(refIds((await api(courses)).data).includes(courseId));
      const publicItem = (await request(page)).data;
      assert.deepEqual(publicItem.introduction, {paragraphs:['Hello']});
      assert.equal(publicItem.target, publicItem.targetScore);
      assert.equal(publicItem.image, course.thumbnail);
      assert.equal(publicItem.tuitionFee, course.listedTuitionVnd);
      assert.ok(!('milestoneId' in publicItem));
      const featured = (await request(publicCourses+'?featured=true')).data;
      assert.deepEqual(featured.find((item: {id:string}) => item.id===courseId), publicItem);
      const order = featured.map((item: {displayOrder:number}) => item.displayOrder);
      assert.deepEqual(order, [...order].sort((a,b) => a-b));
      assert.ok(!refIds((await request(publicCourses+'?featured=false')).data).includes(courseId));
      for (const [status, expected] of [['paused',200], ['archived',404], ['active',200]] as const) {
        assert.equal((await api(detail+'/status','PATCH',{status})).status, 200);
        assert.equal((await request(page)).status, expected);
      }
    });
    await t.test('competing policies serialize, money rounds once and versions preserve server identity and amounts', async () => {
      const responses = await Promise.all([api(policies,'POST',policy), api(policies,'POST',{...policy,policyCode:'other-'+key})]);
      assert.deepEqual(responses.map(r=>r.status).sort(), [201,409]);
      const first = responses.find(r=>r.status===201)!.data;
      assert.equal(first.netTuitionVnd, 50);
      assert.equal(first.courseName, course.name);
      assert.equal(first.history[0].changedBy, 'Catalog Tester');
      assert.equal(first.history[0].versionNumber, 1);
      assert.equal(first.effectiveFrom, policy.effectiveFrom);
      const path = policies+'/'+first.id;
      assert.equal((await api(path,'PUT',{...policy,id:'different'})).status, 400);
      assert.equal((await api(path,'PUT',{...policy,courseId:'missing'})).status, 404);
      assert.equal((await api(path,'PUT',{...policy,effectiveTo:'1999-01-01'})).status, 422);
      assert.equal((await api(path,'PUT',{...policy,effectiveFrom:'2025-02-29'})).status, 422);
      assert.equal((await api(path,'PUT',{...policy,discountPercent:100.001})).status, 422);
      const updated = await api(path,'PUT',{...policy,id:first.id,discountFixedVnd:9999,changeReason:'Ưu đãi toàn phần'});
      assert.equal(updated.status, 200);
      assert.equal(updated.data.netTuitionVnd, 0);
      assert.deepEqual(updated.data.history.map((h: {netTuitionVnd:number})=>h.netTuitionVnd), [0,50]);
      const draft = await api(policies,'POST',{...policy,policyCode:'draft-'+key,status:'draft'});
      assert.equal(draft.status, 201);
      const next = policies+'/'+draft.data.id+'/status';
      assert.equal((await api(next,'PATCH',{status:'active'})).status, 409);
      assert.equal((await api(path+'/status','PATCH',{status:'archived'})).data.history[0].versionNumber, 3);
      assert.equal((await api(next,'PATCH',{status:'active'})).data.history.length, 2);
      const prices = (await api(policies+'/lookup')).data.filter((p: {courseId:string})=>p.courseId===courseId);
      assert.equal(prices.length, 1);
      assert.equal(prices[0].id, draft.data.id);
      assert.ok(!('history' in prices[0]));
      assert.equal((await api(policies,'POST',{...policy,policyCode:'past-'+key,effectiveFrom:'1990-01-01',effectiveTo:'2000-01-01'})).status,409);
      const expired = await api(policies,'POST',{...policy,policyCode:'past-'+key,effectiveFrom:'1990-01-01',effectiveTo:'1999-12-31'});
      assert.equal(expired.data.status,'expired');
      assert.ok(refIds((await api(policies)).data).includes(expired.data.id));
      assert.ok(!refIds((await api(policies+'/lookup')).data).includes(expired.data.id));
      const bounded = await api(policies+'/'+draft.data.id,'PUT',{...policy,policyCode:draft.data.policyCode,effectiveTo:'2099-12-31'});
      assert.equal(bounded.status,200);
      const future = await api(policies,'POST',{...policy,policyCode:'future-'+key,effectiveFrom:'2100-01-01'});
      assert.equal(future.status,201);
      assert.ok(!refIds((await api(policies+'/lookup')).data).includes(future.data.id));
    });
    await t.test('Sales, Academic and Accounting get shared projections with their own permissions', async () => {
      for (const [role, lookup, tuition] of [
        ['SALES',200,200], ['ACADEMIC',200,403], ['ACCOUNTANT',200,200], ['TEACHER',403,403],
      ] as const) {
        await pool.query(`UPDATE user_role_assignments SET role_id=(SELECT id FROM roles WHERE code=$2),scope_type='OWN' WHERE user_id=$1`, [userId,role]);
        const options = await api(courses+'/lookup');
        assert.equal(options.status,lookup);
        if (lookup===200) assert.ok(refIds(options.data).includes(courseId));
        assert.equal((await api(policies+'/lookup')).status,tuition);
        assert.equal((await api(courses)).status,403);
        assert.equal((await api(policies)).status,403);
        assert.equal((await api(detail+'/status','PATCH',{status:'archived'})).status,403);
      }
      await pool.query(`UPDATE user_role_assignments SET role_id=(SELECT id FROM roles WHERE code='ADMIN'),scope_type='BRANCH' WHERE user_id=$1`,[userId]);
      assert.equal((await api(combos)).status, 403);
      assert.equal((await api(combos, 'POST', {})).status, 403);
      assert.equal((await api(courses,'POST',course)).status,403);
      assert.equal((await api(policies,'POST',policy)).status,403);
      await pool.query('UPDATE course_catalogs SET deleted_at=now() WHERE id=$1',[courseId]);
      assert.equal((await request(page)).status,404);
      assert.ok(!refIds((await api(courses+'/lookup')).data).includes(courseId));
    });
  } finally {
    await inTransaction(async db => {
      await db.query(`DELETE FROM tuition_policy_history WHERE policy_id IN (SELECT id FROM tuition_policies WHERE created_by_user_id=$1)`,[userId]);
      await db.query('DELETE FROM tuition_policies WHERE created_by_user_id=$1',[userId]);
      const comboNames = ['Combo A ' + key, 'Combo B ' + key];
      await db.query('DELETE FROM course_combo_items WHERE combo_id IN (SELECT id FROM course_combos WHERE name=ANY($1))', [comboNames]);
      await db.query('DELETE FROM course_combos WHERE name=ANY($1)', [comboNames]);
      await db.query('DELETE FROM course_catalogs WHERE milestone_id=$1',[milestone]);
      await db.query('DELETE FROM toeic_milestones WHERE id=$1',[milestone]);
      await db.query('DELETE FROM auth_sessions WHERE user_id=$1',[userId]);
      await db.query('DELETE FROM user_role_assignments WHERE user_id=$1',[userId]);
      await db.query('DELETE FROM employee_profiles WHERE user_id=$1',[userId]);
      await db.query('DELETE FROM user_accounts WHERE id=$1',[userId]);
      await db.query('DELETE FROM branches WHERE id=$1',[branch]);
    });
  }
});
