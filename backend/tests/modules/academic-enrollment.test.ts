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

const schema = 'academic_test_' + randomUUID().replaceAll('-', '');
const enabled = Boolean(process.env.TEST_DATABASE_URL);
const root = '/staff/academic';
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
async function api(path: string, method = 'GET', body?: object, token?: string, origin = 'http://localhost:5174') {
  const res = await fetch(base + path, {
method, headers: {
      'Content-Type': 'application/json', Origin: origin, ...(token ? { Authorization: 'Bearer ' + token } : {})
    }, ...(body ? { body: JSON.stringify(body) } : {})
});
  const raw = await res.text();
  const json = raw ? JSON.parse(raw) : {};
  return { status: res.status, data: json.data, error: json.error, raw };
}
test('all academic enrollment operations require authentication', async () => {
  for (const [url, method] of [['/students', 'GET'], ['/students', 'POST'], ['/students/id', 'PUT'], ['/students/id/status', 'PATCH'],
  ['/registrations/id/review', 'POST'], ['/placement-queue', 'GET'], ['/placement-contact-logs', 'POST'],
  ['/placement-confirm', 'POST'], ['/classes/id/enrollments', 'POST'], ['/class-transfers', 'POST']])
    assert.equal((await api(root + url, method)).status, 401);
});
test('academic enrollment on PostgreSQL', { skip: !enabled && 'Set TEST_DATABASE_URL' }, async t => {
  const branch = randomUUID(), outside = randomUUID(), actor = randomUUID(), sales = randomUUID(), course = randomUUID();
  await pool.query(`INSERT INTO branches(id,code,name,short_label,address,district,city,phone)
    VALUES($1,'hn','Hà Nội','HN','','','',''),($2,'hcm','TPHCM','HCM','','','','')`, [branch, outside]);
  await pool.query("INSERT INTO roles(code,name,portal_type) SELECT x,x,'STAFF' FROM unnest(ARRAY['ACADEMIC','SALES']) x");
  await seedRolePermissions(pool);
  const password = 'AcademicLocal#123', hash = await hashPassword(password);
  async function staff(id: string, role: string) {
    const name = role.toLowerCase();
    await pool.query("INSERT INTO user_accounts(id,username,email,password_hash,account_type) VALUES($1,$2,$3,$4,'STAFF')", [id, name, name + '@example.test', hash]);
    await pool.query(`INSERT INTO employee_profiles(user_id,employee_code,full_name,phone,email,profile_type,branch_id,department_id)
      SELECT $1,$2,$2,'0900000000',$3,'EMPLOYEE',$4,id FROM departments WHERE code=$5`, [id, name, name + '@example.test', branch, 'dept-' + name]);
    await pool.query(`INSERT INTO user_role_assignments(user_id,role_id,scope_type,scope_ids)
      SELECT $1,id,'BRANCH',ARRAY[$3::uuid] FROM roles WHERE code=$2`, [id, role, branch]);
    const res = await api('/auth/login', 'POST', { identifier: name, password });
    assert.equal(res.status, 200, JSON.stringify(res.error));
    return res.data.accessToken as string;
  }
  const token = await staff(actor, 'ACADEMIC'), salesToken = await staff(sales, 'SALES');
  const call = (path: string, method = 'GET', body?: object) => api(root + path, method, body, token);
  await pool.query("INSERT INTO course_catalogs(id,code,slug,name,target_score_label,status,listed_tuition_vnd) VALUES($1,'LR','foundation-toeic','TOEIC','650','ACTIVE',5000000)", [course]);
  async function offering(code: string, capacity = 5, location = branch) {
    const id = randomUUID();
    await pool.query(`INSERT INTO classes(id,class_code,class_name,course_id,branch_id,start_date,end_date,study_days,start_time,end_time,max_students,status)
      VALUES($1,$2,$2,$3,$4,'2080-06-01','2080-07-31','Thứ 2','17:00','18:00',$5,'OPEN')`, [id, code, course, location, capacity]);
    return id;
  }
  const cls = await offering('JUN', 1), dest = await offering('JUL'), far = await offering('FAR', 10, outside);
  const form = {
fullName: 'Học viên An', phone: '0901234567', email: 'an@example.test', branchId: 'hn',
    currentCourseId: course, entryLc: 150, entryRc: 100, goalLc: 350, goalRc: 300
};
  let student: string;
  await t.test('student writes enforce branch grants, uniqueness and URL identity', async () => {
    assert.equal((await api(root + '/students', 'GET', undefined, salesToken)).status, 403);
    assert.equal((await call('/students', 'POST', { ...form, branchId: 'hcm' })).status, 403);
    assert.equal((await call('/students', 'POST', { ...form, entryLc: -1 })).status, 422);
    const pair = await Promise.all([call('/students', 'POST', form), call('/students', 'POST', { ...form, phone: '+84 901 234 567' })]);
    assert.deepEqual(pair.map(x => x.status).sort(), [201, 409], JSON.stringify(pair.map(x => x.error)));
    const data = pair.find(r => r.status === 201)!.data;
    student = data.id;
    assert.equal(data.learningStatus, 'waiting_placement');
    assert.deepEqual(data.entryScore, { lc: 150, rc: 100, total: 250 });
    assert.equal((await call('/students/' + student, 'PUT', { ...form, id: randomUUID() })).status, 400);
    assert.equal((await call('/students/' + student, 'PUT', { ...form, branchId: 'hcm' })).status, 403);
    const edit = await call('/students/' + student, 'PUT', { ...form, id: student, note: 'Học buổi tối' });
    assert.equal(edit.data.note, 'Học buổi tối');
    assert.equal((await call('/students')).data.length, 1);
  });
  async function registration(phone: string, email?: string, preferred = cls) {
    const lead = (await pool.query(`INSERT INTO leads(full_name,phone,email,assigned_sale_id,preferred_branch_id)
      VALUES('Học viên Sales',$1,$2,$3,$4) RETURNING id`, [phone, email, sales, branch])).rows[0].id;
    const res = await api('/staff/sales/registrations', 'POST', {
      mode: 'submit', leadId: lead, courseId: course, branchId: 'hn', classId: preferred,
      scoreGoal: { skillCategory: 'listening_reading', currentScore: 250, targetScore: 650, scaleVersionCode: 'TEMP' },
      commitment: { advisedOutcomeLabel: '650', attendanceAndHomeworkConditions: 'Học đủ buổi', consultationNote: '', customerConfirmedInfo: true },
      estimatedTuition: { listedTuitionVnd: 1, discountAmountVnd: 0, netEstimatedTuitionVnd: 1, hasPricingData: true }
    }, salesToken);
    assert.equal(res.status, 201, JSON.stringify(res.error));
    return res.data.id as string;
  }
  const reg = await registration(form.phone, form.email);
  const reg2 = await registration('0981222333');
  const confirm = (candidateKey: string, targetClassId: string) => call('/placement-confirm', 'POST', { candidateKey, targetClassId });
  const review = (id: string, nextStatus: string, reviewerNote?: string) =>
    call('/registrations/' + id + '/review', 'POST', { registrationId: id, nextStatus, reviewerNote });
  const transfer = (fromClassId: string, toClassId: string) => call('/class-transfers', 'POST', { studentId: student, fromClassId, toClassId, reason: 'Đổi ca học' });
  const enroll = (id: string, target: string, extra = {}) => call('/classes/' + target + '/enrollments', 'POST', { studentId: id, classId: target, ...extra });
  await t.test('review matrix, queue DTO, server identity and contact history', async () => {
    assert.equal((await review(reg, 'Approved')).status, 409);
    for (const id of [reg, reg2]) {
      const queue = await call('/placement-queue?today=2080-06-01');
      assert.equal(queue.status, 200, JSON.stringify(queue.error));
      assert.ok(queue.data.pendingRegistrations.some((r: any) => r.id === id && r.status === 'Submitted' && r.netEstimatedTuitionVnd === 5000000));
      assert.ok(!queue.data.openClasses.some((c: any) => c.id === far));
      assert.equal((await review(id, 'Reviewing')).raw, '');
      assert.equal((await review(id, 'Rejected')).status, 400);
      assert.equal((await review(id, 'Approved', 'Đủ thông tin')).status, 204);
    }
    const log = await call('/placement-contact-logs', 'POST', {
targetKey: reg, studentOrLeadName: 'Sai tên', phone: '000',
      resultSummary: 'Đồng ý xếp lớp', nextFollowUpDate: '2080-06-01', contactedByUserId: sales
});
    assert.equal(log.status, 201, JSON.stringify(log.error));
    assert.equal(log.data.phone, form.phone);
    assert.equal(log.data.contactedByUserId, actor);
    assert.equal(log.data.studentOrLeadName, 'Học viên Sales');
    const queue = (await call('/placement-queue')).data;
    assert.equal(queue.candidates.find((r: any) => r.registrationId === reg).latestContactLog.id, log.data.id);
    assert.ok(queue.candidates.some((r: any) => r.studentId === student));
    assert.equal(queue.pendingRegistrations.length, 0);
    assert.equal((await confirm(reg, far)).status, 403);
    assert.equal((await enroll(student, cls, { classId: dest })).status, 400);
  });
  let enrollment: string, bill: string;
  await t.test('competing requests convert an approved registration once, using the existing student and frozen tuition', async () => {
    await pool.query('UPDATE course_catalogs SET listed_tuition_vnd=7000000 WHERE id=$1', [course]);
    const pair = await Promise.all([confirm(reg, cls), confirm(reg, cls)]);
    assert.deepEqual(pair.map(r => r.status).sort(), [200, 409], JSON.stringify(pair.map(r => r.error)));
    const placed = pair.find(r => r.status === 200)!.data;
    assert.deepEqual(Object.keys(placed).sort(), ['classCode', 'enrollmentCode', 'studentCode']);
    const rows = (await pool.query('SELECT * FROM enrollments WHERE source_registration_id=$1', [reg])).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].student_id, student);
    assert.equal(Number(rows[0].agreed_tuition_vnd), 5000000);
    enrollment = rows[0].id;
    const history = (await pool.query("SELECT changed_by_user_id FROM registration_status_history WHERE registration_id=$1 AND to_status='CONVERTED'", [reg])).rows;
    assert.deepEqual(history, [{ changed_by_user_id: actor }]);
    assert.equal((await confirm(reg2, cls)).status, 409);
    assert.equal((await pool.query("SELECT id FROM student_profiles WHERE phone='0981222333'")).rowCount, 0);
    assert.equal((await pool.query('SELECT status FROM course_registrations WHERE id=$1', [reg2])).rows[0].status, 'APPROVED');
    const res = await pool.query(`INSERT INTO receivables(receivable_code,student_id,enrollment_id,course_id,class_id,branch_id,
      listed_tuition_vnd,total_receivable_vnd,paid_confirmed_vnd,due_date,status,created_by_user_id)
      VALUES('RCV-1',$1,$2,$3,$4,$5,5000000,5000000,1000000,'2080-06-01','PARTIALLY_PAID',$6) RETURNING id`,
      [student, enrollment, course, cls, branch, actor]);
    bill = res.rows[0].id;
  });
  await t.test('transfers keep the original receivable through successive moves and retain both rosters', async () => {
    assert.equal((await transfer(cls, far)).status, 403);
    const moved = await transfer(cls, dest);
    assert.equal(moved.status, 204, JSON.stringify(moved.error));
    assert.equal((await transfer(cls, dest)).status, 404);
    assert.equal((await transfer(dest, cls)).status, 204);
    const paid = (await pool.query('SELECT enrollment_id,class_id,paid_confirmed_vnd FROM receivables WHERE id=$1', [bill])).rows[0];
    assert.equal(paid.enrollment_id, enrollment);
    assert.equal(paid.class_id, cls);
    assert.equal(Number(paid.paid_confirmed_vnd), 1000000);
    const states = await pool.query('SELECT class_code,enrolled_students,status FROM classes WHERE id=ANY($1) ORDER BY class_code', [[cls, dest]]);
    assert.deepEqual(states.rows, [{ class_code: 'JUL', enrolled_students: 0, status: 'OPEN' }, { class_code: 'JUN', enrolled_students: 1, status: 'FULL' }]);
    assert.equal((await pool.query('SELECT id FROM class_transfer_history WHERE student_id=$1', [student])).rowCount, 2);
    const active = (await pool.query("SELECT * FROM enrollments WHERE student_id=$1 AND status='ACTIVE'", [student])).rows[0];
    assert.equal(active.billing_exemption_reason, 'TRANSFER');
    assert.equal(Number(active.agreed_tuition_vnd), 5000000);
    assert.equal(active.source_registration_id, reg);
  });
  await t.test('return from hold preserves tuition and releasing an enrollment frees the seat', async () => {
    await pool.query("UPDATE enrollments SET status='HOLD' WHERE student_id=$1 AND status='ACTIVE'", [student]);
    await pool.query("UPDATE student_profiles SET status='WAITING_PLACEMENT' WHERE id=$1", [student]);
    assert.equal((await confirm(student, dest)).status, 200);
    assert.equal((await pool.query("SELECT billing_exemption_reason FROM enrollments WHERE student_id=$1 AND status='ACTIVE'", [student])).rows[0].billing_exemption_reason, 'RETURN_FROM_HOLD');
    assert.equal((await pool.query('SELECT class_id FROM receivables WHERE id=$1', [bill])).rows[0].class_id, dest);
    const statusUrl = '/students/' + student + '/status';
    const body = { studentId: student, actorUserId: actor, nextStatus: 'dropped' };
    assert.equal((await call(statusUrl, 'PATCH', { ...body, actorUserId: sales, note: 'Đã nghỉ' })).status, 400);
    assert.equal((await call(statusUrl, 'PATCH', body)).status, 400);
    const dropped = await call(statusUrl, 'PATCH', { ...body, note: 'Đã nghỉ' });
    assert.equal(dropped.status, 200, JSON.stringify(dropped.error));
    assert.equal(dropped.data.learningStatus, 'dropped');
    assert.equal(dropped.data.currentClassId, undefined);
    assert.equal((await pool.query('SELECT enrolled_students FROM classes WHERE id=$1', [dest])).rows[0].enrolled_students, 0);
    assert.equal((await confirm(reg2, cls)).status, 200);
    const newStudent = (await call('/students')).data.find((s: any) => s.sourceRegistrationId === reg2);
    assert.equal(newStudent.goalScore.total, 650);
    assert.equal(newStudent.commitmentSummary.conditionsText, 'Học đủ buổi');
  });
  await t.test('last-seat contention and actual session conflicts are checked under the lock', async () => {
    const last = await offering('LAST', 1);
    const create = (phone: string) => call('/students', 'POST', { ...form, phone, email: '' });
    const ids = [(await create('0902222333')).data.id, (await create('0902222444')).data.id];
    const pair = await Promise.all(ids.map(id => enroll(id, last)));
    assert.deepEqual(pair.map(x => x.status).sort(), [201, 409]);
    const result = pair.find(x => x.status === 201)!.data;
    assert.equal(result.agreedTuitionVnd, 7000000);
    assert.equal(result.branchId, 'hn');
    const retry = () => enroll(result.studentId, dest);
    assert.equal((await retry()).status, 409);
    // The only actual session is on Tuesday. The legacy Monday schedule no longer overlaps.
    await pool.query(`INSERT INTO schedule_sessions(class_id,session_number,week_index,session_date,start_time,end_time,official_title)
      VALUES($1,1,1,'2080-06-04','17:00','18:00','Buổi thực tế')`, [last]);
    const alternate = await retry();
    assert.equal(alternate.status, 201, JSON.stringify(alternate.error));
  });
  await t.test('portal student and direct enrollment share the approved registration and ignore stale prices', async () => {
    const phone = '0987123456', email = 'portal@example.test';
    const portal = await api('/auth/register', 'POST', { username: 'portal08', fullName: 'Học viên cổng web', phone, email, password });
    assert.equal(portal.status, 201, JSON.stringify(portal.error));
    const account = portal.data.user.id;
    const profile = (await pool.query('UPDATE student_profiles SET branch_id=$2 WHERE user_id=$1 RETURNING id', [account, branch])).rows[0].id;
    const id = await registration(phone, email, dest);
    assert.equal((await review(id, 'Reviewing')).status, 204);
    assert.equal((await review(id, 'Approved')).status, 204);
    const { registration_code: code } = (await pool.query('SELECT registration_code FROM course_registrations WHERE id=$1', [id])).rows[0];
    const extra = { sourceRegistrationCode: code, agreedTuitionVnd: 1, discountSnapshotVnd: 999 };
    assert.equal((await enroll(student, dest, extra)).status, 409);
    const placed = await enroll(profile, dest, extra);
    assert.equal(placed.status, 201, JSON.stringify(placed.error));
    assert.equal(placed.data.studentId, profile);
    assert.equal(placed.data.agreedTuitionVnd, 7000000);
    assert.equal(placed.data.discountSnapshotVnd, 0);
    const login = await api('/auth/login', 'POST', { identifier: 'portal08', password }, undefined, 'http://localhost:5173');
    assert.equal(login.status, 200, JSON.stringify(login.error));
    const overview = await api('/students/me/portal-overview', 'GET', undefined, login.data.accessToken);
    assert.equal(overview.status, 200, JSON.stringify(overview.error));
    assert.equal(overview.data.hasEnrollment, true);
    assert.equal(overview.data.classInfo.id, dest);
    assert.equal(overview.data.enrollments[0].sourceRegistrationCode, code);
    assert.equal(overview.data.enrollments[0].agreedTuitionVnd, 7000000);
    assert.equal((await confirm(id, dest)).status, 409);
    assert.equal((await pool.query('SELECT user_id FROM student_profiles WHERE phone=$1', [phone])).rows.length, 1);
  });
  await t.test('legacy waiting profiles retain receivable links after resuming without an open hold', async () => {
    const resumeClass = await offering('RESUME');
    await pool.query("UPDATE student_profiles SET status='WAITING_PLACEMENT' WHERE id=$1", [student]);
    assert.equal((await confirm(student, resumeClass)).status, 200);
    assert.equal((await transfer(resumeClass, dest)).status, 204);
    const originalBill = (await pool.query('SELECT class_id,enrollment_id FROM receivables WHERE id=$1', [bill])).rows[0];
    assert.deepEqual(originalBill, { class_id: dest, enrollment_id: enrollment });
  });
  await t.test('branch changes immediately filter students, review data, classes, and contact logs', async () => {
    await pool.query("UPDATE user_role_assignments SET scope_ids=ARRAY[$2::uuid] WHERE user_id=$1", [actor, outside]);
    assert.deepEqual((await call('/students')).data, []);
    const q = (await call('/placement-queue')).data;
    assert.deepEqual(q.candidates, []);
    assert.deepEqual(q.contactLogs, []);
    assert.deepEqual(q.openClasses.map((c: { id: string }) => c.id), [far]);
    assert.equal((await confirm(reg, far)).status, 403);
    assert.equal((await call('/students/' + student, 'PUT', { ...form, branchId: 'hcm' })).status, 403);
  });
});
