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

const schema = 'request_test_' + randomUUID().replaceAll('-', '');
const enabled = Boolean(process.env.TEST_DATABASE_URL);
const academic = '/staff/academic', requests = academic + '/student-requests';
const teacher = '/staff/teacher/teaching-requests', reviews = academic + '/teaching-requests';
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
async function api(path: string, token?: string, body?: object, client = false) {
  const res = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:' + (client ? '5173' : '5174'),
      ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(body ? { body: JSON.stringify(body) } : {})
  });
  const json = res.status === 204 ? {} : await res.json();
  return { status: res.status, data: json.data, error: json.error };
}
function expect(res: Awaited<ReturnType<typeof api>>, status = 200) {
  assert.equal(res.status, status, JSON.stringify(res.error));
  return res.data;
}
test('phase 10 routes require authentication', async () => {
  for (const url of [academic + '/dashboard', academic + '/classes/id', reviews, requests]) expect(await api(url), 401);
  for (const url of ['/support-requests', requests, requests + '/id/status', teacher, teacher + '/id/cancel', reviews + '/id/review'])
    expect(await api(url, undefined, {}), 401);
});
test('academic requests and teacher assignments through HTTP', { skip: !enabled && 'Set TEST_DATABASE_URL' }, async t => {
  const branch = randomUUID(), other = randomUUID(), course = randomUUID(), password = 'RequestsLocal#123';
  const hash = await hashPassword(password);
  await pool.query(`INSERT INTO branches(id,code,name,short_label,address,district,city,phone)
    VALUES($1,'hn','Hà Nội','HN','','','',''),($2,'dn','Đà Nẵng','DN','','','','')`, [branch, other]);
  await pool.query("INSERT INTO roles(code,name,portal_type) VALUES('ACADEMIC','Giáo vụ','STAFF'),('TEACHER','Giảng viên','STAFF'),('STUDENT','Học viên','CLIENT')");
  await seedRolePermissions(pool);
  async function staff(name: string, location: string, isTeacher = false, dual = false) {
    const id = randomUUID();
    await pool.query("INSERT INTO user_accounts(id,username,email,password_hash,account_type) VALUES($1,$2,$3,$4,'STAFF')", [id, name, name + '@example.test', hash]);
    await pool.query(`INSERT INTO employee_profiles(user_id,employee_code,full_name,phone,email,profile_type,branch_id,department_id)
      SELECT $1,$2,$2,'0900000000',$3,$4,$5,id FROM departments WHERE code=$6`, [id, name, name + '@example.test',
      isTeacher ? 'TEACHER' : 'EMPLOYEE', location, isTeacher ? 'dept-teaching' : 'dept-academic']);
    await pool.query(`INSERT INTO user_role_assignments(user_id,role_id,scope_type,scope_ids)
      SELECT $1,id,CASE WHEN code='TEACHER' THEN 'OWN' ELSE 'BRANCH' END,ARRAY[$2::uuid] FROM roles WHERE code=ANY($3)`,
      [id, location, dual ? ['TEACHER', 'ACADEMIC'] : [isTeacher ? 'TEACHER' : 'ACADEMIC']]);
    return { id, token: expect(await api('/auth/login', undefined, { identifier: name, password })).accessToken as string };
  }
  const admin = await staff('academic10', branch), distant = await staff('academicfar', other);
  const tutor = await staff('teacher10', branch, true, true), colleague = await staff('teacher11', branch, true);
  const reg = expect(await api('/auth/register', undefined, { username: 'student10', email: 'student10@example.test',
    fullName: 'Học viên 10', phone: '0988888888', password }, true), 201);
  const studentId = (await pool.query('UPDATE student_profiles SET branch_id=$2 WHERE user_id=$1 RETURNING id', [reg.user.id, branch])).rows[0].id;
  const portal = expect(await api('/auth/login', undefined, { identifier: 'student10', password }, true)).accessToken;
  await pool.query("INSERT INTO course_catalogs(id,code,slug,name,target_score_label,status,listed_tuition_vnd) VALUES($1,'C10','course10','TOEIC','650','ACTIVE',5000000)", [course]);
  async function offering(code: string, day: string, location = branch) {
    return (await pool.query(`INSERT INTO classes(class_code,class_name,course_id,branch_id,start_date,study_days,start_time,end_time,status)
      VALUES($1,$1,$2,$3,'2080-06-01',$4,'17:00','18:00','OPEN') RETURNING id`, [code, course, location, day])).rows[0].id as string;
  }
  const first = await offering('A10', 'Thứ 2'), next = await offering('B10', 'Thứ 3'), far = await offering('C10', 'Thứ 4', other);
  const call = (path: string, body?: object) => api(path, admin.token, body);
  const origin = expect(await call(academic + '/classes/' + first + '/enrollments', { studentId, classId: first }), 201).id;
  const make = (requestType: string, targetClassId?: string) => call(requests,
    { studentId, requestType, targetClassId, reason: 'Đổi lịch học', detailNote: 'Buổi tối', effectiveDate: '2080-06-01' });
  const change = (id: string, toStatus: string, extra = {}) => call(requests + '/' + id + '/status', { requestId: id, toStatus, ...extra });
  const submit = (id: string, who = tutor.token) => api(teacher, who, { classId: id, note: 'Tôi có thể nhận lớp.' });
  const review = (id: string, decision: string, who = admin.token, reviewNote?: string) =>
    api(reviews + '/' + id + '/review', who, { requestId: id, decision, reviewNote });
  let holdId: string;
  await t.test('portal identity, defaults, branch limits and the transition matrix', async () => {
    const form = { type: 'hold', reason: 'Tạm nghỉ', content: 'Cần nghỉ', contact: '0909000000', studentId: randomUUID(), effectiveDate: '2080-06-01' };
    expect(await api('/support-requests', admin.token, form), 403);
    expect(await api('/support-requests', portal, { ...form, holdUntilDate: '2080-05-01' }, true), 400);
    const saved = expect(await api('/support-requests', portal, form, true), 201);
    holdId = saved.id;
    assert.equal(saved.studentId, studentId);
    assert.equal(saved.contact, form.contact);
    assert.equal(saved.holdUntilDate, '2080-07-31');
    assert.equal(saved.status, 'Pending');
    assert.equal(expect(await call(requests))[0].requestCode, saved.requestCode);
    assert.deepEqual(expect(await api(requests, distant.token)), []);
    expect(await api(requests + '/' + holdId + '/status', distant.token, { requestId: holdId, toStatus: 'Approved' }), 403);
    expect(await api(requests, colleague.token), 403);
    expect(await change(holdId, 'Completed'), 409);
    expect(await change(holdId, 'Rejected'), 400);
    expect(await change(holdId, 'Reviewing', { requestId: randomUUID() }), 400);
    expect(await change(holdId, 'Reviewing'));
    expect(await change(holdId, 'Approved'));
    assert.equal((await pool.query('SELECT status FROM enrollments WHERE id=$1', [origin])).rows[0].status, 'ACTIVE');
    const pair = await Promise.all([change(holdId, 'Completed'), change(holdId, 'Completed')]);
    assert.deepEqual(pair.map(r => r.status).sort(), [200, 409]);
    const detail = expect(await call(academic + '/classes/' + first));
    assert.equal(detail.classInfo.enrolledStudents, 1);
    assert.equal(detail.roster[0].enrollment.status, 'hold');
    assert.equal(detail.roster[0].student.learningStatus, 'hold');
  });
  await t.test('resume and transfer preserve the original tuition and create only one transfer', async () => {
    const r = expect(await make('resume', first), 201);
    expect(await change(r.id, 'Approved'));
    expect(await change(r.id, 'Completed'));
    const current = expect(await call(academic + '/classes/' + first)).roster[0].enrollment;
    assert.equal(current.agreedTuitionVnd, 5000000);
    assert.equal((await pool.query('SELECT id FROM finance_unbilled WHERE id=$1', [origin])).rowCount, 1);
    const bill = (await pool.query(`INSERT INTO receivables(student_id,enrollment_id,course_id,class_id,branch_id,listed_tuition_vnd,total_receivable_vnd,
      due_date,created_by_user_id) VALUES($1,$2,$3,$4,$5,5000000,5000000,'2080-07-01',$6) RETURNING id`, [studentId, origin, course, first, branch, admin.id])).rows[0].id;
    const x = expect(await make('transfer'), 201);
    expect(await change(x.id, 'Approved'), 400);
    expect(await change(x.id, 'Approved', { targetClassId: far }), 403);
    expect(await change(x.id, 'Approved', { targetClassId: next }));
    await pool.query("UPDATE classes SET status='CANCELLED' WHERE id=$1", [next]);
    expect(await change(x.id, 'Completed'), 409);
    assert.equal(expect(await call(requests)).find((q: any) => q.id === x.id).status, 'Approved');
    await pool.query("UPDATE classes SET status='OPEN' WHERE id=$1", [next]);
    const pair = await Promise.all([change(x.id, 'Completed'), change(x.id, 'Completed')]);
    assert.deepEqual(pair.map(r => r.status).sort(), [200, 409]);
    const detail = expect(await call(academic + '/classes/' + next));
    assert.equal(detail.roster[0].student.id, studentId);
    assert.equal(detail.transferHistory.length, 1);
    assert.equal(detail.transferHistory[0].transferredByUserId, admin.id);
    assert.equal(expect(await call(academic + '/classes/' + first)).roster.length, 0);
    assert.deepEqual((await pool.query('SELECT class_id,enrollment_id FROM receivables WHERE id=$1', [bill])).rows[0], { class_id: next, enrollment_id: origin });
    expect(await call(academic + '/classes/' + far), 404);
  });
  await t.test('resume without a target enters placement, then retake uses completed course eligibility', async () => {
    const hold = expect(await make('hold'), 201);
    expect(await change(hold.id, 'Approved'));
    expect(await change(hold.id, 'Completed'));
    const resume = expect(await make('resume'), 201);
    expect(await change(resume.id, 'Approved'));
    expect(await change(resume.id, 'Completed'));
    const dash = expect(await call(academic + '/dashboard?today=2080-06-01'));
    assert.equal(dash.kpis.waitingPlacementCount, 1);
    assert.equal(dash.kpis.totalClassesCount, 2);
    assert.equal(dash.waitingPlacementItems[0].studentId, studentId);
    assert.ok(dash.recentActivities.length > 0 && dash.recentActivities.length <= 6);
    expect(await call(academic + '/dashboard?today=invalid'), 422);
    expect(await make('retake', first), 409);
    expect(await call(academic + '/placement-confirm', { candidateKey: studentId, targetClassId: next }));
    const returned = expect(await call(academic + '/classes/' + next)).roster[0].enrollment;
    assert.equal(returned.billingExemptionReason, 'return_from_hold');
    await pool.query("UPDATE enrollments SET status='COMPLETED',ended_at=now() WHERE id=$1", [returned.id]);
    await pool.query("UPDATE student_profiles SET status='COMPLETED' WHERE id=$1", [studentId]);
    const retake = expect(await make('retake', first), 201);
    expect(await change(retake.id, 'Approved'));
    expect(await change(retake.id, 'Completed'));
    const enrollment = expect(await call(academic + '/classes/' + first)).roster[0].enrollment;
    assert.equal(enrollment.billingExemptionReason, 'retake');
    assert.equal(enrollment.agreedTuitionVnd, 0);
    assert.equal((await pool.query('SELECT id FROM receivables WHERE student_id=$1', [studentId])).rowCount, 1);
  });
  await t.test('terminal decisions preserve the enrollment and an approved request cannot change a replacement enrollment', async () => {
    const cancelled = expect(await make('hold'), 201);
    expect(await change(cancelled.id, 'Approved'));
    expect(await change(cancelled.id, 'Cancelled'));
    expect(await change(cancelled.id, 'Completed'), 409);
    const rejected = expect(await make('hold'), 201);
    assert.equal(expect(await change(rejected.id, 'Rejected', { resolutionNote: 'Học viên tiếp tục học.' })).reviewedByUserId, admin.id);
    expect(await change(rejected.id, 'Approved'), 409);
    const stale = expect(await make('hold'), 201);
    expect(await change(stale.id, 'Approved'));
    expect(await call(academic + '/class-transfers', { studentId, fromClassId: first, toClassId: next, reason: 'Đổi ca' }), 204);
    expect(await change(stale.id, 'Completed'), 409);
    assert.equal((await pool.query("SELECT status FROM enrollments WHERE student_id=$1 AND status='ACTIVE'", [studentId])).rowCount, 1);
    assert.equal(expect(await call(requests)).find((r: any) => r.id === stale.id).status, 'Approved');
  });
  await t.test('teaching request ownership, duplicate submission, cancellation and self-review', async () => {
    const pair = await Promise.all([submit(first), submit(first)]);
    assert.deepEqual(pair.map(r => r.status).sort(), [201, 409]);
    const id = pair.find(r => r.status === 201)!.data.id;
    expect(await api(teacher + '/' + id + '/cancel', colleague.token, {}), 403);
    expect(await review(id, 'Approved', tutor.token), 403);
    expect(await review(id, 'Approved', distant.token), 403);
    expect(await api(teacher + '/' + id + '/cancel', tutor.token, {}));
    expect(await review(id, 'Approved'), 409);
    const again = expect(await submit(first), 201);
    expect(await review(again.id, 'Rejected'), 400);
    assert.equal(expect(await review(again.id, 'Rejected', admin.token, 'Đã có phương án')).status, 'Rejected');
  });
  await t.test('parallel approvals serialize the teacher timetable including legacy classes and actual sessions', async () => {
    const overlap = await offering('D10', 'Thứ 2');
    const a = expect(await submit(first), 201), b = expect(await submit(overlap), 201);
    const pair = await Promise.all([review(a.id, 'Approved'), review(b.id, 'Approved')]);
    assert.deepEqual(pair.map(r => r.status).sort(), [200, 409], JSON.stringify(pair));
    assert.equal((await pool.query('SELECT id FROM classes WHERE teacher_id=(SELECT id FROM employee_profiles WHERE user_id=$1)', [tutor.id])).rowCount, 1);
    const actual = await offering('E10', 'Thứ 6');
    await pool.query(`INSERT INTO schedule_sessions(class_id,session_number,week_index,session_date,start_time,end_time,official_title)
      VALUES($1,1,1,'2080-06-03','17:00','18:00','Buổi dời lịch')`, [actual]); // Monday
    expect(await submit(actual), 409);
    const request = expect(await submit(actual, colleague.token), 201);
    expect(await review(request.id, 'Approved'));
    assert.equal((await pool.query(`SELECT e.user_id FROM schedule_sessions s JOIN employee_profiles e ON e.id=s.teacher_id WHERE s.class_id=$1`, [actual])).rows[0].user_id, colleague.id);
    assert.equal(expect(await call(academic + '/classes/' + actual)).teachingRequests[0].teacherId, colleague.id);
    assert.equal(expect(await api(reviews, distant.token)).length, 0);
    assert.equal(expect(await call(academic + '/dashboard')).pendingTeachingRequestsCount, 1);
  });
  await t.test('two teachers cannot both be assigned to the same open class', async () => {
    const target = await offering('F10', 'Thứ 7');
    const a = expect(await submit(target), 201), b = expect(await submit(target, colleague.token), 201);
    const pair = await Promise.all([review(a.id, 'Approved'), review(b.id, 'Approved')]);
    assert.deepEqual(pair.map(r => r.status).sort(), [200, 409]);
    const winner = pair.find(r => r.status === 200)!.data;
    const detail = expect(await call(academic + '/classes/' + target));
    assert.equal(detail.classInfo.teacherId, winner.teacherId);
    assert.equal(detail.teachingRequests.filter((r: any) => r.status === 'Approved').length, 1);
  });
});
