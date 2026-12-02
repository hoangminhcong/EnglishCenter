import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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
      SELECT value,value,'STAFF' FROM unnest(ARRAY['ADMIN']) value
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
    await t.test('database assigns distinct course codes and preserves the public URL on rename', async () => {
      const payload = { ...course, name:'Khởi động TOEIC', status:'active', code:undefined, slug:undefined, duration:undefined };
      const [first, second] = await Promise.all([api(courses,'POST',payload), api(courses,'POST',payload)]);
      for (const result of [first, second]) {
        assert.equal(result.status,201,JSON.stringify(result.error));
        assert.equal(result.data.duration,'24 buổi');
        assert.match(result.data.code,/^KH-\d+$/);
        assert.equal(result.data.slug,'khoi-dong-toeic-'+result.data.code.toLowerCase());
      }
      assert.notEqual(first.data.code,second.data.code);
      const edit = await api(courses+'/'+first.data.id,'PUT',{...payload,name:'TOEIC căn bản',sessionsCount:32});
      assert.equal(edit.status,200);
      assert.equal(edit.data.code,first.data.code);
      assert.equal(edit.data.slug,first.data.slug);
      assert.equal((await request(publicCourses+'/'+first.data.slug)).data.duration,'32 buổi');
      assert.equal((await request(publicCourses+'/'+first.data.slug)).data.name,'TOEIC căn bản');
    });
    await t.test('course content and replacement thumbnails survive separate edits and public reads', async () => {
      const contentPath = detail + '/content';
      const existing = (await api(contentPath)).data;
      const draft = { ...existing, bannerImage: '/banner.jpg',
        introduction: { heading: 'Giới thiệu', paragraphs: ['Kỹ năng nghe', '  '] },
        benefits: { items: [{id:'b1',title:'Nghe',description:'Luyện phản xạ'}] },
        expectedOutcomes: { items: ['Hiểu hội thoại'] },
        teachingMethod: { paragraphs: [], highlights: ['Thực hành'] },
        curriculum: [{id:'c1',title:'Khởi động',topics:['Từ vựng']}],
        gallery: [{src:'/class.jpg'}], testimonials: [{id:'s1',studentName:'An',score:'700',comment:'Dễ hiểu'}],
        faqs: [{id:'f1',question:'Học khi nào?',answer:'Buổi tối'}] };
      assert.equal((await request(contentPath)).status,401);
      assert.equal((await api(contentPath,'PUT',{...draft,gallery:[{src:'blob:old'}]})).status,422);
      const saved = await api(contentPath,'PUT',draft);
      assert.equal(saved.status,200);
      assert.deepEqual(saved.data.introduction.paragraphs,['Kỹ năng nghe']);
      assert.equal((await api(contentPath,'PUT',draft)).status,409);
      assert.deepEqual((await api(contentPath)).data,saved.data);
      await pool.query('UPDATE course_catalogs SET thumbnail_url=$2 WHERE id=$1',[courseId,'blob:expired']);
      assert.equal((await request(page)).data.thumbnail,'');
      const thumbnail = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
      assert.equal((await api(detail,'PUT',{...course,status:'active',thumbnail:'blob:temporary'})).status,422);
      assert.equal((await api(detail,'PUT',{...course,status:'active',thumbnail})).data.thumbnail,thumbnail);
      const publicItem = (await request(page)).data;
      assert.equal(publicItem.thumbnail,thumbnail);
      assert.equal(publicItem.image,thumbnail);
      const {revision, ...sections} = saved.data;
      assert.ok(revision);
      for (const [key, value] of Object.entries(sections)) assert.deepEqual(publicItem[key],value);
      const current = (await api(contentPath)).data;
      assert.equal((await api(contentPath,'PUT',{...current,faqs:[]})).status,200);
      assert.equal((await request(page)).data.thumbnail,thumbnail);
      assert.deepEqual((await request(page)).data.faqs,[]);
    });
    await t.test('Foundation repair restores its three sections once and preserves other course content', async () => {
      const sql = await readFile(new URL('../../src/db/migrations/008_restore_foundation_course_details.sql', import.meta.url), 'utf8');
      await inTransaction(async db => {
        await db.query(`CREATE TEMP TABLE course_catalogs ON COMMIT DROP AS
          SELECT code, slug, name, deleted_at, introduction, benefits, expected_outcomes
          FROM course_catalogs WITH NO DATA`);
        await db.query(`INSERT INTO course_catalogs (code,slug,name) VALUES
          ('KH-1','foundation-toeic-xay-nen-kh-1','Foundation TOEIC (Xây nền)'), ('KH-2','beginners','Beginners')`);
        assert.equal((await db.query(sql)).rowCount,1);
        const {rows:[restored]} = await db.query("SELECT * FROM course_catalogs WHERE code='KH-1'");
        assert.equal(restored.introduction.bullets.length,2);
        assert.equal(restored.benefits.items.length,4);
        assert.equal(restored.expected_outcomes.items.length,5);
        assert.ok(restored.expected_outcomes.media.videoUrl);
        const benefitsText = restored.benefits.items.map((item: {title: string; description: string}) =>
          item.title + ': ' + item.description.replaceAll('–','-')).join(' ');
        const intro = {paragraphs:restored.introduction.paragraphs,heading:restored.name,bullets:[]};
        await db.query("UPDATE course_catalogs SET introduction=$1,benefits=$2,expected_outcomes=NULL WHERE code='KH-1'",
          [intro,{items:[],heading:benefitsText}]);
        assert.equal((await db.query(sql)).rowCount,1);
        assert.equal((await db.query(sql)).rowCount,0);
        await db.query("UPDATE course_catalogs SET benefits=$1,expected_outcomes=NULL,introduction=NULL WHERE code='KH-1'",
          [{items:[{title:'Nội dung riêng',description:'Đã sửa'}]}]);
        assert.equal((await db.query(sql)).rowCount,0);
        assert.equal((await db.query("SELECT introduction FROM course_catalogs WHERE code='KH-2'")).rows[0].introduction,null);
      });
    });
    await t.test('Scoped admins can read shared options and cannot administer the catalog', async () => {
      for (const [role, lookup, tuition] of [
        ['ADMIN',200,200],
      ] as const) {
        await pool.query(`UPDATE user_role_assignments SET role_id=(SELECT id FROM roles WHERE code=$2),scope_type='OWN' WHERE user_id=$1`, [userId,role]);
        const options = await api(courses+'/lookup');
        assert.equal(options.status,lookup);
        if (lookup===200) assert.ok(refIds(options.data).includes(courseId));
        assert.equal((await api(policies+'/lookup')).status,tuition);
        assert.equal((await api(courses)).status,403);
        assert.equal((await api(detail+'/content')).status,403);
        assert.equal((await api(detail+'/content','PUT',{revision:'old'})).status,403);
        assert.equal((await api(policies)).status,403);
        assert.equal((await api(detail+'/status','PATCH',{status:'archived'})).status,403);
      }
      await pool.query(`UPDATE user_role_assignments SET role_id=(SELECT id FROM roles WHERE code='ADMIN'),scope_type='BRANCH' WHERE user_id=$1`,[userId]);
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
