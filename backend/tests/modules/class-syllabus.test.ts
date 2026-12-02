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
const classes = '/staff/academic/classes';
const syllabi = '/staff/academic/course-syllabi';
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

async function request(path: string, method = 'GET', body?: object, token?: string) {
  const response = await fetch(base + path, { method,
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5174',
      ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await response.json();
  return { status: response.status, data: json.data, error: json.error };
}

test('phase 06 staff routes require a session and public schedule filters are validated', async () => {
  for (const [url, method] of [[classes,'GET'],[classes,'POST'],[classes+'/id','PUT'],[syllabi,'GET'],[syllabi,'POST'],
    [syllabi+'/id/sessions','PUT'],[syllabi+'/id/activate','POST'],[training+'/classes','GET'],
    [training+'/public-schedules','GET'],[training+'/center-classes','GET']]) {
    assert.equal((await request(url!, method)).status, 401);
  }
  for (const query of ['', '?month=13', '?month=1&year=x']) assert.equal((await request(publicSchedules+query)).status, 422);
});

test('academic classes, training, public schedules and syllabi share real scoped data', { skip: !dbEnabled && 'Set TEST_DATABASE_URL' }, async t => {
  const branch = randomUUID();
  const course = randomUUID();
  const teacher = randomUUID();
  const employee = randomUUID();
  const password = 'TrainingTest#123';
  const hash = await hashPassword(password);
  await pool.query(`INSERT INTO roles(code,name,portal_type) SELECT role,role,'STAFF' FROM unnest(ARRAY['ADMIN','ACADEMIC','TEACHER','SALES']) role`);
  await seedRolePermissions(pool);
  await pool.query(`INSERT INTO branches (id,code,name,short_label,address,district,city,phone)
    VALUES ($1,'hn','Hà Nội','HN','HN','','','0123456789'),(gen_random_uuid(),'hue','Huế','HU','H','','','0987654321')`, [branch]);
  await pool.query(`INSERT INTO course_catalogs(id,code,slug,name,schedule_title,schedule_subtitle,target_score_label,sessions_count,status)
    VALUES ($1,'LR','lr','Listening & Reading','TOEIC L&R','Cơ bản','450+',24,'ACTIVE')`, [course]);
  for (const [id, role] of [[employee,'ACADEMIC'],[teacher,'TEACHER']]) {
    await pool.query(`INSERT INTO user_accounts(id,username,email,password_hash,account_type,provisioning_method)
      VALUES ($1,$2,$3,$4,'STAFF','TEMPORARY_PASSWORD')`, [id,role.toLowerCase(),role+'@example.test',hash]);
    await pool.query(`INSERT INTO employee_profiles(user_id,employee_code,full_name,phone,email,profile_type,branch_id,department_id)
      SELECT $1,$2,$2,'0900000000',$3,$4,$5,id FROM departments WHERE code='dept-teaching'`,
      [id,role,role+'@example.test',role==='TEACHER'?'TEACHER':'EMPLOYEE',branch]);
    await pool.query(`INSERT INTO user_role_assignments(user_id,role_id,scope_type) SELECT $1,id,'ALL' FROM roles WHERE code=$2`, [id,role]);
  }
  const login = await request('/auth/login','POST',{identifier:'academic',password});
  assert.equal(login.status, 200);
  const api = (path: string, method = 'GET', body?: object) => request(path,method,body,login.data.accessToken);
  const grant = (role: string, scope = 'ALL', ids: string[] = []) => pool.query(
    `UPDATE user_role_assignments SET role_id=(SELECT id FROM roles WHERE code=$2),scope_type=$3,scope_ids=$4 WHERE user_id=$1`,
    [employee,role,scope,ids]);
  const lesson = { sessionNumber: 1, activityType: 'demo', topicTitle: 'Nghe Part 1', learningObjectives: 'Nhận biết từ khóa',
    lcSummary: 'LC', rcSummary: '', teachingMaterials: [] };
  const version = { courseId:course, versionCode:'v1', effectiveFrom:'2083-01-01', summaryNote:'Chương trình LC' };
  const draft = await api(syllabi,'POST',version);
  assert.equal(draft.status, 201);
  assert.equal(draft.data.updatedByName, 'ACADEMIC');
  const v1 = draft.data.id;
  const sessionId = draft.data.sessions[0].id;
  const form = { classCode:'hn-1', className:'Lớp Hà Nội', courseId:course, branchId:'hn', teacherId:teacher, studyMode:'Offline',
    startDate:'2083-03-01', endDate:'2083-04-14', studyDays:'Thứ 2 - Thứ 4 - Thứ 6', startTime:'18:30', endTime:'20:30',
    maxStudents:20, roomLabel:'P101', status:'open', isPublishedOnWeb:true };
  const listPublic = () => request(publicSchedules+'?month=3&year=2083&branchId=hn&courseId='+course);

  await t.test('syllabus versions validate sources, session numbers and concurrent edits', async () => {
    assert.equal((await api(syllabi,'POST',version)).status,409);
    assert.equal((await api(syllabi,'POST',{...version,versionCode:'bad',cloneFromSyllabusId:'missing'})).status,404);
    const edit = (data: object) => api(syllabi+'/'+v1+'/sessions','PUT',data);
    assert.equal((await edit({...lesson, id:sessionId})).status,200);
    assert.equal((await edit({...lesson, id:'wrong'})).status,404);
    assert.equal((await edit({...lesson, sessionNumber:25})).status,400);
    const competing = await Promise.all([edit({...lesson,sessionNumber:2}),edit({...lesson,sessionNumber:2})]);
    assert.deepEqual(competing.map(r=>r.status).sort(),[200,409]);
    assert.equal((await api(syllabi+'/'+v1+'/activate','POST',{})).data.status,'active');
  });
  const created = await api(classes,'POST',{...form,enrolledStudents:99,teacherName:'Fake'});
  assert.equal(created.status,201,JSON.stringify(created.error));
  const id = created.data.id;
  const update = (patch: object) => api(classes+'/'+id,'PUT',{...form,...patch});
  const sessions = () => pool.query(`SELECT id,session_number,to_char(session_date,'YYYY-MM-DD') AS date,official_title,status
     FROM schedule_sessions WHERE class_id=$1 AND status<>'CANCELLED' ORDER BY session_number`,[id]);

  await t.test('24 course sessions fit exactly 20 times before the inclusive deadline, preserving lesson IDs on edits', async () => {
    assert.equal(created.data.teacherId,teacher);
    assert.equal(created.data.teacherName,'TEACHER');
    assert.equal(created.data.enrolledStudents,0);
    assert.equal(created.data.branchId,'hn');
    const first = (await sessions()).rows;
    assert.equal(first.length,20);
    assert.equal(first[0].date,form.startDate);
    assert.equal(first[0].official_title,lesson.topicTitle);
    assert.equal(first.at(-1).date,form.endDate);
    const clone = await api(syllabi,'POST',{...version,versionCode:'v2'});
    assert.equal(clone.status,201);
    assert.equal(clone.data.sessions.length,2);
    assert.notEqual(clone.data.sessions[0].id,sessionId);
    await api(syllabi+'/'+clone.data.id+'/activate','POST',{});
    assert.equal((await api(syllabi+'/'+v1+'/sessions','PUT',{...lesson,id:sessionId})).status,409);
    assert.equal((await update({endDate:'2083-03-03'})).status,200);
    assert.deepEqual((await sessions()).rows.map(s=>s.id),first.slice(0,2).map(s=>s.id));
    assert.equal((await update({})).status,200);
    assert.deepEqual((await sessions()).rows.map(s=>s.id),first.map(s=>s.id));
    assert.equal((await pool.query('SELECT syllabus_version_id FROM classes WHERE id=$1',[id])).rows[0].syllabus_version_id,v1);
    assert.equal((await api(classes,'POST',{...form,classCode:'invalid',teacherId:employee})).status,404);
    assert.equal((await update({id:'different'})).status,400);
    assert.equal((await update({endTime:'17:00'})).status,422);
    assert.equal((await update({courseId:'missing'})).status,404);
    assert.equal((await update({branchId:'missing'})).status,404);
    assert.equal((await api(classes,'POST',form)).status,409);
  });

  await t.test('teacher overlaps roll back the whole class and touching time slots can coexist', async () => {
    const slot = {...form,startTime:'20:30',endTime:'22:00',branchId:'hue',isPublishedOnWeb:false};
    const pair = await Promise.all([api(classes,'POST',{...slot,classCode:'other-a'}),api(classes,'POST',{...slot,classCode:'other-b'})]);
    assert.deepEqual(pair.map(r=>r.status).sort(),[201,409]);
    assert.equal((await api(classes)).data.length,2);
    assert.equal((await api(classes,'POST',{...form,classCode:'overlap'})).status,409);
    const flex = await api(classes,'POST',{...form,classCode:'flex',studyDays:'Linh hoạt',startTime:'Linh hoạt',endTime:'',isPublishedOnWeb:false});
    assert.equal(flex.status,201);
    assert.equal((await pool.query('SELECT id FROM schedule_sessions WHERE class_id=$1',[flex.data.id])).rowCount,0);
  });

  await t.test('public schedule filters hide unpublished, cancelled and unavailable locations and omit staff fields', async () => {
    const [row] = (await listPublic()).data;
    assert.equal(row.id,id);
    assert.equal(row.courseName,'TOEIC L&R');
    assert.equal(row.branchShortLabel,'HN');
    assert.equal(row.year,2083);
    assert.equal(row.month,3);
    assert.ok(!('teacherId' in row) && !('roomLabel' in row));
    assert.deepEqual((await request(publicSchedules+'?month=4')).data,[]);
    for (const patch of [{isPublishedOnWeb:false},{status:'ongoing'},{status:'cancelled'}]) {
      assert.equal((await update(patch)).status,200);
      assert.deepEqual((await listPublic()).data,[]);
    }
    assert.equal((await update({})).status,200);
    await pool.query('UPDATE branches SET show_in_schedule=false WHERE id=$1',[branch]);
    assert.deepEqual((await listPublic()).data,[]);
    await pool.query('UPDATE branches SET show_in_schedule=true WHERE id=$1',[branch]);
  });

  await t.test('reference openings keep day and month without becoming enrollable classes', async () => {
    await pool.query(`INSERT INTO opening_schedule_references(course_id,branch_id,month,day,class_label,study_days,time_label)
      VALUES ($1,$2,3,15,'F01','T2,4,6','18:00 - 19:45'), ($1,NULL,3,NULL,'Cá nhân','Linh hoạt','Linh hoạt')`, [course,branch]);
    const references = publicSchedules + '/references';
    const listed = await request(references + '?month=3');
    assert.equal(listed.status,200);
    assert.deepEqual(listed.data.map((row: {branchId: string | null; day: number | null}) => [row.branchId,row.day]), [['hn',15],[null,null]]);
    assert.deepEqual((await request(references + '?month=4')).data, []);
    assert.equal((await request(references + '?month=13')).status,422);
    assert.deepEqual((await listPublic()).data.map((row: {id: string}) => row.id), [id]);
    await pool.query('UPDATE branches SET show_in_schedule=false WHERE id=$1',[branch]);
    assert.deepEqual((await request(references + '?month=3')).data.map((row: {branchId: string | null}) => row.branchId), [null]);
    await pool.query('UPDATE branches SET show_in_schedule=true WHERE id=$1',[branch]);
  });

  await t.test('real enrollments govern capacity, cancellation and training indicators', async () => {
    await pool.query(`INSERT INTO student_profiles(student_code,full_name,phone,branch_id)
      SELECT n::text,'Student','0900000000',$1 FROM generate_series(1,3) n`,[branch]);
    await pool.query(`INSERT INTO enrollments(enrollment_code,student_id,course_id,class_id,branch_id,agreed_tuition_vnd,status)
      SELECT student_code,id,$1,$2,$3,0,CASE student_code WHEN '1' THEN 'ACTIVE' WHEN '2' THEN 'HOLD' ELSE 'TRANSFERRED' END
      FROM student_profiles`,[course,id,branch]);
    assert.equal((await update({status:'cancelled'})).status,409);
    assert.equal((await update({maxStudents:1})).status,400);
    const cls = (await api(classes)).data.find((c:{id:string})=>c.id===id);
    assert.equal(cls.remainingSeats,18);
    assert.equal((await listPublic()).data[0].enrolledStudents,2);
    await pool.query("UPDATE schedule_sessions SET status='COMPLETED' WHERE class_id=$1 AND session_number=20",[id]);
    assert.equal((await update({endDate:'2083-03-20'})).status,409);
    assert.equal((await sessions()).rowCount,20);
    await grant('ADMIN');
    const actual = (await api(training+'/classes')).data.find((c:{id:string})=>c.id===id);
    assert.equal(actual.completedSessions,1);
    assert.equal(actual.totalSessions,20);
    assert.equal(actual.enrolledCount,2);
    assert.equal(actual.teacherCode,'TEACHER');
    assert.deepEqual((await api(training+'/public-schedules')).data.map((c:{id:string})=>c.id),[id]);
    assert.equal((await api(classes,'POST',form)).status,403);
  });

  await t.test('Sales and Academic branch grants constrain both reads and destination changes', async () => {
    await grant('SALES','BRANCH',[branch]);
    const choices = await api(training+'/center-classes');
    assert.equal(choices.status,200);
    assert.ok(choices.data.some((c:{id:string})=>c.id===id));
    assert.ok(choices.data.every((c:{branchId:string})=>c.branchId==='hn'));
    assert.equal((await api(training+'/classes')).status,403);
    assert.equal((await api(classes)).status,403);
    await grant('ACADEMIC','BRANCH',[branch]);
    assert.ok((await api(classes)).data.every((c:{branchId:string})=>c.branchId==='hn'));
    assert.equal((await update({branchId:'hue'})).status,403);
    assert.equal((await api(syllabi)).status,403);
    await grant('ACADEMIC');
    assert.equal((await api(syllabi)).data.filter((s:{status:string})=>s.status==='active').length,1);
  });
});
