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

const dbEnabled = Boolean(process.env.TEST_DATABASE_URL);
const schema = 'classes_test_' + randomUUID().replaceAll('-', '');
const classes = '/staff/training/schedules';
const training = '/staff/training';
const publicSchedules = '/public/schedules';
let server: Server;
let base: string;

before(async () => {
  if (dbEnabled) {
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
    if (dbEnabled) await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
  } finally {
    await pool.end();
  }
});

async function request(path: string, method = 'GET', body?: object, token?: string, origin = 'http://localhost:5174') {
  const response = await fetch(base + path, { method,
    headers: { 'Content-Type': 'application/json', Origin: origin,
      ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await response.json();
  return { status: response.status, data: json.data, error: json.error };
}

test('phase 06 staff routes require a session and public schedule filters are validated', async () => {
  for (const [url, method] of [[classes,'GET'],[classes,'POST'],[classes+'/id','PUT'],[training+'/classes','GET'],
    [training+'/public-schedules','GET'],[training+'/center-classes','GET']]) {
    assert.equal((await request(url!, method)).status, 401);
  }
  for (const query of ['', '?month=13', '?month=1&year=x']) assert.equal((await request(publicSchedules+query)).status, 422);
});

test('Admin publishes and edits schedules and receives read-only client consultations', { skip: !dbEnabled && 'Set TEST_DATABASE_URL' }, async t => {
  const branch = randomUUID();
  const course = randomUUID();
  const employee = randomUUID();
  const password = 'TrainingTest#123';
  const hash = await hashPassword(password);
  await pool.query(`INSERT INTO roles(code,name,portal_type) SELECT role,role,'STAFF' FROM unnest(ARRAY['ADMIN']) role`);
  await seedRolePermissions(pool);
  await pool.query(`INSERT INTO branches (id,code,name,short_label,address,district,city,phone)
    VALUES ($1,'hn','Hà Nội','HN','HN','','','0123456789'),(gen_random_uuid(),'hue','Huế','HU','H','','','0987654321')`, [branch]);
  await pool.query(`INSERT INTO course_catalogs(id,code,slug,name,schedule_title,schedule_subtitle,target_score_label,sessions_count,status)
    VALUES ($1,'LR','lr','Listening & Reading','TOEIC L&R','Cơ bản','450+',24,'ACTIVE')`, [course]);
  await pool.query(`INSERT INTO user_accounts(id,username,email,password_hash,account_type,provisioning_method)
    VALUES ($1,$2,$3,$4,'STAFF','TEMPORARY_PASSWORD')`, [employee,'admin','admin'+'@example.test',hash]);
  await pool.query(`INSERT INTO employee_profiles(user_id,employee_code,full_name,phone,email,profile_type,branch_id,department_id)
    SELECT $1,$2,$2,'0900000000',$3,$4,$5,id FROM departments WHERE code='dept-board'`,
    [employee,'Admin','admin'+'@example.test','EMPLOYEE',branch]);
  await pool.query(`INSERT INTO user_role_assignments(user_id,role_id,scope_type) SELECT $1,id,'ALL' FROM roles WHERE code=$2`, [employee,'ADMIN']);
  const login = await request('/auth/login','POST',{identifier:'admin',password});
  assert.equal(login.status, 200);
  const api = (path: string, method = 'GET', body?: object) => request(path,method,body,login.data.accessToken);
  const form = { className:'Lớp Hà Nội', courseId:course, branchId:'hn', studyMode:'Offline',
    startDate:'2083-03-01', endDate:'2083-04-14', studyDays:'Thứ 2 - Thứ 4 - Thứ 6', startTime:'18:30', endTime:'20:30',
    maxStudents:20, roomLabel:'P101', status:'open', isPublishedOnWeb:true };
  const listPublic = () => request(publicSchedules+'?month=3&year=2083&branchId=hn&courseId='+course);

  const created = await api(classes,'POST',form);
  assert.equal(created.status,201,JSON.stringify(created.error));
  const id = created.data.id;
  assert.match(created.data.classCode, /^LOP-\d+$/);
  assert.equal((await listPublic()).data[0].id,id);
  assert.ok((await pool.query('SELECT 1 FROM schedule_sessions WHERE class_id=$1',[id])).rowCount);
  const formData = { source:'schedule-modal', fullName:'Người đăng ký', phone:'0912345678', courseName:'TOEIC', scheduleId:id, note:'Liên hệ buổi tối' };
  assert.equal((await request('/public/consultations','POST',formData)).status,201);
  assert.equal((await request('/staff/consultations')).status,401);
  assert.equal((await request('/public/consultations','POST',{...formData,phone:'abc'})).status,422);
  const inbox = await api('/staff/consultations');
  assert.equal(inbox.status,200); assert.equal(inbox.data.items[0].note,formData.note); assert.equal(inbox.data.items[0].classCode,created.data.classCode);
  assert.equal((await api('/staff/consultations/'+inbox.data.items[0].id,'PUT',{})).status,404);
  assert.equal((await api(classes+'/'+id,'PUT',{...form,isPublishedOnWeb:false})).status,200);
  assert.deepEqual((await listPublic()).data,[]);
  assert.equal((await request('/public/consultations','POST',formData)).status,409);
  assert.equal((await request('/public/consultations','POST',{source:'footer-form',fullName:'Khách',phone:'0987654321',courseName:'TOEIC'})).status,201);
  for(const removed of ['/staff/accounts','/staff/academic/classes','/staff/sales/dashboard','/staff/accounting/payments','/staff/teacher/classes','/students/me/portal-overview']) assert.equal((await api(removed)).status,404);

  await t.test('consultation search and source filters cover every page', async () => {
    await pool.query(`INSERT INTO consultation_requests (details)
      SELECT jsonb_build_object('source','course-page','fullName','Đặng Hồng '||n,
        'courseName','TOEIC','phone','0912345678') FROM generate_series(1,26) n`);
    const filtered = '/staff/consultations?q=dang%20hong&source=course-page';
    const first = (await api(filtered)).data;
    const second = (await api(filtered+'&page=2')).data;
    assert.equal(first.total,26);
    assert.equal(first.items.length,25);
    assert.equal(first.hasMore,true);
    assert.equal(second.items.length,1);
    assert.equal(second.hasMore,false);
    assert.ok(first.items.every((x: {id:string}) => x.id !== second.items[0].id));
    assert.equal((await api('/staff/consultations?q=dang%20hong&source=footer-form')).data.total,0);
    assert.equal((await api('/staff/consultations?q=%25')).data.total,0);
    assert.equal((await api('/staff/consultations?source=unknown')).status,422);
  });

  await t.test('directory lists only existing student accounts and grants read-only global access', async () => {
    const path = '/staff/student-accounts';
    const studentId = randomUUID();
    await pool.query(`INSERT INTO user_accounts(id,username,email,password_hash,account_type,status,deleted_at)
      VALUES ($1,'registered','registered@example.test',$2,'STUDENT','ACTIVE',NULL),
      (gen_random_uuid(),'locked','locked@example.test',$2,'STUDENT','LOCKED',NULL),
      (gen_random_uuid(),'deleted','deleted@example.test',$2,'STUDENT','ACTIVE',now())`, [studentId, hash]);
    await pool.query(`INSERT INTO student_profiles(user_id,full_name,phone,branch_id)
      VALUES($1,'Đặng Hương','0987654321',$2),(NULL,'Hồ sơ chưa có tài khoản','0987000000',$2)`, [studentId,branch]);
    const page = await api(path);
    assert.equal(page.status,200);
    assert.equal(page.data.total,2);
    const result = (await api(path+'?q=dang%20huong&status=ACTIVE')).data;
    assert.equal(result.total,1);
    const student = result.items[0];
    assert.equal(student.id,studentId);
    assert.equal(student.phone,'0987654321');
    assert.deepEqual(Object.keys(student).sort(),['id','username','email','status','createdAt','lastLoginAt','fullName','studentCode','phone'].sort());
    assert.equal((await api(path+'?status=LOCKED')).data.items[0].username,'locked');
    assert.equal((await api(path+'?q=admin')).data.total,0);
    assert.equal((await api(path+'?page=2')).data.items.length,0);
    assert.equal((await api(path+'?status=STAFF')).status,422);
    assert.equal((await request(path)).status,401);
    const clientLogin = await request('/auth/login','POST',{ identifier:'registered', password }, undefined,'http://localhost:5173');
    assert.equal(clientLogin.data.outcome,'AUTHENTICATED');
    assert.equal((await request(path,'GET',undefined,clientLogin.data.accessToken)).status,403);
    for (const method of ['POST','PUT','PATCH','DELETE']) {
      assert.equal((await api(path,method,{})).status,404);
      assert.equal((await api(path+'/'+studentId,method,{})).status,404);
    }
    await pool.query("UPDATE user_role_assignments SET scope_type='BRANCH',scope_ids=ARRAY[$2::uuid] WHERE user_id=$1",[employee,branch]);
    assert.equal((await api(path)).status,403);
  });

});
