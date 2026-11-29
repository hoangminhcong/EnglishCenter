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

const schema = 'teaching_test_' + randomUUID().replaceAll('-', '');
const enabled = Boolean(process.env.TEST_DATABASE_URL);
const root = '/staff/teacher';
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

test('all phase 11 routes require authentication', async () => {
  for (const url of ['/assignments', '/attendance/id', '/classes', '/classes/id', '/dashboard', '/grades', '/progress', '/schedule', '/teaching-plans'])
    expect(await api(root + url), 401);
  for (const url of ['/assignments', '/assignments/id/close', '/attendance', '/grades', '/submissions/id/grade'])
    expect(await api(root + url, undefined, {}), 401);
  for (const url of ['/assignments/id', '/grades/id', '/teaching-plans/id'])
    expect(await api(root + url, undefined, {}, false, 'PUT'), 401);
  expect(await api('/assignments/id/submissions', undefined, {}), 401);
  expect(await api('/staff/academic/students/id'), 401);
});
test('teaching across the staff and student portals', { skip: !enabled && 'Set TEST_DATABASE_URL' }, async t => {
  const branch = randomUUID(), course = randomUUID(), password = 'TeachingLocal#123', hash = await hashPassword(password);
  await pool.query("INSERT INTO branches(id,code,name,short_label,address,district,city,phone) VALUES($1,'hn','Hà Nội','HN','','','','')", [branch]);
  await pool.query("INSERT INTO roles(code,name,portal_type) VALUES('ACADEMIC','Giáo vụ','STAFF'),('TEACHER','Giảng viên','STAFF'),('STUDENT','Học viên','CLIENT')");
  await seedRolePermissions(pool);
  async function staff(name: string, role: string) {
    const user = randomUUID();
    await pool.query("INSERT INTO user_accounts(id,username,email,password_hash,account_type) VALUES($1,$2,$3,$4,'STAFF')", [user, name, name + '@example.test', hash]);
    const employee = (await pool.query(`INSERT INTO employee_profiles(user_id,employee_code,full_name,phone,email,profile_type,branch_id,department_id)
      SELECT $1,$2,$2,'0987654321',$3,$4,$5,id FROM departments WHERE code=$6 RETURNING id`, [user, name, name + '@example.test',
      role === 'TEACHER' ? 'TEACHER' : 'EMPLOYEE', branch, role === 'TEACHER' ? 'dept-teaching' : 'dept-academic'])).rows[0].id;
    await pool.query(`INSERT INTO user_role_assignments(user_id,role_id,scope_type,scope_ids)
      SELECT $1,id,$3,ARRAY[$4::uuid] FROM roles WHERE code=$2`, [user, role, role === 'TEACHER' ? 'OWN' : 'BRANCH', branch]);
    return { user, employee, token: expect(await api('/auth/login', undefined, { identifier: name, password })).accessToken };
  }
  async function learner(name: string, phone: string) {
    const reg = expect(await api('/auth/register', undefined, { username: name, fullName: name, email: name + '@example.test', phone, password }, true), 201);
    const id = (await pool.query('UPDATE student_profiles SET branch_id=$2 WHERE user_id=$1 RETURNING id', [reg.user.id, branch])).rows[0].id;
    return { id, token: expect(await api('/auth/login', undefined, { identifier: name, password }, true)).accessToken };
  }
  const instructor = await staff('tutor11a', 'TEACHER'), outsider = await staff('tutor11b', 'TEACHER'), admin = await staff('academic11', 'ACADEMIC');
  const alice = await learner('alice11', '0987666611'), bob = await learner('bobby11', '0987666612');
  const portalPath = '/students/me/portal-overview';
  const portal = (token: string, suffix = '') => api(portalPath + suffix, token, undefined, true);
  await t.test('portal returns the account profile before enrollment and rejects staff sessions', async () => {
    expect(await api(portalPath), 401);
    expect(await portal(instructor.token), 403);
    const overview = expect(await portal(alice.token, '?studentId=' + bob.id));
    assert.equal(overview.student.id, alice.id);
    assert.equal(overview.hasEnrollment, false);
    assert.equal(overview.classInfo, null);
    for (const key of ['enrollments', 'lessons', 'assignments', 'attendance', 'assessmentGrades', 'supportRequests', 'generalResources']) {
      assert.deepEqual(overview[key], []);
    }
    assert.equal(overview.examResults.midTerm, null);
    assert.match(overview.referenceToday, /^\d{4}-\d{2}-\d{2}$/);
  });
  await pool.query("INSERT INTO course_catalogs(id,code,slug,name,target_score_label,status) VALUES($1,'TC11','test11','TOEIC','650','ACTIVE')", [course]);
  async function offering(code: string, teacher: string | null) {
    return (await pool.query(`INSERT INTO classes(class_code,class_name,course_id,branch_id,teacher_id,start_date,study_days,start_time,end_time,status)
      VALUES($1,$1,$2,$3,$4,'2020-01-01','Thứ 2','17:00','18:00','OPEN') RETURNING id`, [code, course, branch, teacher])).rows[0].id;
  }
  async function session(cls: string, number: number, offset: number) {
    return (await pool.query(`INSERT INTO schedule_sessions(class_id,session_number,week_index,session_date,start_time,end_time,official_title)
      VALUES($1,$2,1,(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date+$3::int,'17:00','18:00','TOEIC') RETURNING id`, [cls, number, offset])).rows[0].id;
  }
  const mine = await offering('T11-A', instructor.employee), foreign = await offering('T11-B', outsider.employee), open = await offering('T11-C', null);
  const day = await session(mine, 1, 0), tomorrow = await session(mine, 2, 1), otherSession = await session(foreign, 1, 0);
  await session(open, 1, 1);
  for (const s of [alice, bob]) {
    await pool.query(`INSERT INTO enrollments(student_id,course_id,class_id,branch_id) VALUES($1,$2,$3,$4)`, [s.id, course, mine, branch]);
    await pool.query("UPDATE student_profiles SET status='STUDYING',current_class_id=$2,current_course_id=$3 WHERE id=$1", [s.id, mine, course]);
  }
  const call = (url: string, body?: object, method?: string) => api(root + url, instructor.token, body, false, method);
  const homework = { submissionType: 'homework', driveLink: 'https://drive.google.com/file/d/test', partScores: { lc: 4, rc: 6 } };
  const form = {
    classId: mine, sessionId: day, code: 'HW-11', title: 'Listening', instructions: 'Làm bài và nộp', dueDate: '2099-12-31',
    submissionFormat: 'drive_link', maxScore: 100, partMaxQuestions: { lc: 10, rc: 10 }, targetScope: 'group', targetGroupLabel: 'A', targetStudentIds: [alice.id]
  };
  const send = (id: string, body: object, who = alice.token) => api('/assignments/' + id + '/submissions', who, body, true);
  await t.test('classes, teacher schedule, ownership and session plans share real assignments', async () => {
    const list = expect(await call('/classes'));
    assert.deepEqual(list.map((c: any) => c.id), [mine]);
    assert.equal(list[0].activeEnrolledCount, 2);
    expect(await call('/classes/' + foreign), 403);
    const schedule = expect(await call('/schedule'));
    assert.equal(schedule.mySessions.length, 2);
    assert.equal(schedule.openClassesNeedingTeacher.find((c: any) => c.id === open).conflictClassCode, 'T11-A');
    const request = {
      sessionId: day, topicTitle: 'Unit one', lcContent: 'Listening', rcContent: 'Reading', learningObjectives: 'Review',
      materialLinks: ['https://example.test/unit'], completionStatus: 'completed'
    };
    expect(await call('/teaching-plans/' + day, { ...request, sessionId: tomorrow }, 'PUT'), 400);
    expect(await call('/teaching-plans/' + otherSession, { ...request, sessionId: otherSession }, 'PUT'), 403);
    const saved = expect(await call('/teaching-plans/' + day, request, 'PUT'));
    assert.equal(saved.teacherId, instructor.user);
    assert.equal(expect(await call('/teaching-plans?classId=' + mine)).find((r: any) => r.session.id === day).plan.id, saved.id);
    assert.equal(expect(await call('/classes/' + mine)).teachingPlans[0].id, saved.id);
    expect(await api(root + '/schedule', alice.token, undefined, true), 403);
  });
  await t.test('attendance uses server time, validates the batch and records changes once', async () => {
    const body = { sessionId: day, todayYmdVn: '2099-12-31', entries: [{ studentId: alice.id, status: 'Present' }] };
    expect(await call('/attendance', { ...body, sessionId: tomorrow }), 400);
    expect(await call('/attendance', { ...body, entries: [...body.entries, { studentId: randomUUID(), status: 'Present' }] }), 400);
    assert.ok(expect(await call('/attendance/' + day)).rows.every((r: any) => r.effectiveStatus === 'Unmarked'));
    expect(await call('/attendance', body), 204);
    const changed = { ...body, entries: [{ studentId: alice.id, status: 'Unexcused' }] };
    expect(await call('/attendance', changed), 400);
    const pair = await Promise.all([call('/attendance', { ...changed, editReason: 'Sổ lớp' }), call('/attendance', { ...changed, editReason: 'Sổ lớp' })]);
    for (const res of pair) expect(res, 204);
    const sheet = expect(await call('/attendance/' + day));
    assert.equal(sheet.auditLogs.length, 1);
    assert.equal(sheet.auditLogs[0].previousStatus, 'Present');
    assert.equal(sheet.auditLogs[0].reason, 'Sổ lớp');
    assert.equal(sheet.rows.find((r: any) => r.student.id === alice.id).effectiveStatus, 'Unexcused');
  });
  await t.test('targeted homework, revision, resubmission, grade history and closure', async () => {
    expect(await call('/assignments', { ...form, targetStudentIds: [randomUUID()] }), 400);
    const assignment = expect(await call('/assignments', form), 201);
    const path = '/assignments/' + assignment.id;
    const listed = expect(await call('/assignments?classId=' + mine)).find((r: any) => r.assignment.id === assignment.id);
    assert.equal(listed.submissions.length, 1);
    const sub = listed.submissions[0], grade = '/submissions/' + sub.id + '/grade';
    const decision = { submissionId: sub.id, decision: 'Graded', score: 90.5, evaluationOutcome: 'passed', teacherFeedback: 'Tốt' };
    expect(await call(grade, decision), 409);
    expect(await send(assignment.id, homework, bob.token), 403);
    expect(await send(assignment.id, { ...homework, partScores: { lc: 11, rc: 1 } }), 400);
    expect(await send(assignment.id, { ...homework, driveLink: 'https://example.test/test' }), 400);
    const submitted = expect(await send(assignment.id, { ...homework, studentId: bob.id }));
    assert.equal(submitted.studentId, alice.id);
    assert.equal(submitted.status, 'submitted');
    expect(await api(root + grade, outsider.token, decision), 403);
    expect(await call(grade, { ...decision, decision: 'ReturnedForRevision', score: null, teacherFeedback: 'Bổ sung câu 5' }));
    expect(await send(assignment.id, homework));
    expect(await call(grade, { ...decision, score: 101 }), 400);
    assert.equal(expect(await call(grade, decision)).score, 90.5);
    assert.equal(expect(await call(grade, { ...decision, score: 91.5 })).score, 91.5);
    const result = (await pool.query('SELECT data FROM student_submission_results WHERE id=$1', [sub.id])).rows[0].data;
    assert.equal(result.status, 'passed');
    assert.equal(result.score, 91.5);
    expect(await send(assignment.id, homework), 409);
    expect(await call(path, { ...form, assignmentId: assignment.id, maxScore: 50 }, 'PUT'), 400);
    expect(await call(path, { ...form, assignmentId: assignment.id, targetStudentIds: [bob.id] }, 'PUT'));
    const updated = expect(await call('/assignments'))[0];
    assert.equal(updated.submissions.length, 2);
    assert.equal(updated.gradedCount, 1);
    expect(await call(path + '/close', { reason: 'Kết thúc buổi' }));
    expect(await send(assignment.id, homework, bob.token), 409);
    expect(await call(path, { ...form, assignmentId: assignment.id }, 'PUT'), 409);
  });
  await t.test('demo totals, late submission and teacher confirmation', async () => {
    const demo = expect(await call('/assignments', { ...form, code: 'DEMO11', isDemoTest: true }), 201);
    await pool.query("UPDATE class_assignments SET due_at=now()-interval '1 minute' WHERE id=$1", [demo.id]);
    expect(await send(demo.id, homework), 400);
    const saved = expect(await send(demo.id, { submissionType: 'demo', demoScores: { lc: 300, rc: 350, total: 1 } }));
    assert.equal(saved.demoScores.total, 650);
    assert.equal(saved.isConfirmedByTeacher, false);
    const listed = expect(await call('/assignments')).find((r: any) => r.assignment.id === demo.id);
    const sub = listed.submissions[0];
    assert.equal(sub.status, 'LateSubmitted');
    const confirmed = expect(await call('/submissions/' + sub.id + '/grade', {
      submissionId: sub.id, decision: 'Graded', score: 88,
      teacherFeedback: 'Đã đối chiếu', demoScores: { lcScore: 310, rcScore: 350, totalScore: 1, isConfirmedByTeacher: true }
    }));
    assert.equal(confirmed.demoScores.totalScore, 660);
    const result = (await pool.query('SELECT data FROM student_submission_results WHERE id=$1', [sub.id])).rows[0].data;
    assert.deepEqual(result.demoScores, { lc: 310, rc: 350, total: 660 });
    assert.equal(result.isConfirmedByTeacher, true);
  });
  await t.test('grade ownership, concurrent midterms, missing scores and academic read-only detail', async () => {
    const g = {
      classId: mine, studentId: alice.id, assessmentTitle: 'Midterm', examDate: '2026-01-01', category: 'mid', maxListeningScore: 50,
      maxReadingScore: 50, listeningScore: null, readingScore: null
    };
    const pair = await Promise.all([call('/grades', g), call('/grades', g)]);
    assert.deepEqual(pair.map(r => r.status).sort(), [201, 409]);
    const grade = pair.find(r => r.status === 201)!.data;
    const path = '/grades/' + grade.id;
    expect(await call(path, { ...g, listeningScore: 10, readingScore: 20 }, 'PUT'), 400);
    expect(await call(path, { ...g, studentId: bob.id, changeReason: 'Đổi học viên' }, 'PUT'), 400);
    expect(await call(path, { ...g, listeningScore: 51, readingScore: 20, changeReason: 'Sửa' }, 'PUT'), 422);
    const book = expect(await call('/grades?classId=' + mine));
    assert.equal(book.studentSummaries.find((r: any) => r.studentId === alice.id).weightedAveragePercent, null);
    expect(await call(path, { ...g, listeningScore: 10, readingScore: 20, changeReason: 'Kiểm tra lại' }, 'PUT'));
    expect(await call('/grades', { ...g, category: 'homework', listeningScore: 50, readingScore: 40 }), 201);
    const filtered = expect(await call('/grades?category=mid'));
    assert.equal(filtered.grades.length, 1);
    const row = filtered.studentSummaries.find((r: any) => r.studentId === alice.id);
    assert.equal(row.weightedAveragePercent, 50);
    assert.equal(row.completionState, 'partial');
    assert.ok(filtered.auditLogs.some((l: any) => l.gradeId === grade.id && l.previousTotal === null && l.nextTotal === 30));
    assert.ok(filtered.auditLogs.some((l: any) => l.previousTotal === 90.5 && l.nextTotal === 91.5));
    const detail = expect(await api('/staff/academic/students/' + alice.id, admin.token));
    assert.equal(detail.gradesReadOnly.length, 2);
    assert.equal(detail.enrollments[0].classId, mine);
    assert.deepEqual(detail.academicRequests, []);
    expect(await api('/staff/academic/students/' + alice.id, instructor.token), 403);
    const progress = expect(await call('/progress?classId=' + mine)).find((r: any) => r.student.id === alice.id);
    assert.equal(progress.attendanceRatePercent, 0);
    assert.equal(progress.needsSupport, true);
    const dash = expect(await call('/dashboard'));
    assert.equal(dash.kpis.assignedClassesCount, 1);
    assert.equal(dash.kpis.todaySessionsCount, 1);
    assert.equal(dash.unmarkedSessions[0].unmarkedCount, 1);
    assert.equal(dash.todaySessions[0].id, day);
  });
  await t.test('attendance creation and correction require their respective permission', async () => {
    const earlier = await session(mine, 3, -1);
    const present = { studentId: alice.id, status: 'Present' };
    const mark = (entries: object[]) => call('/attendance', { sessionId: earlier, todayYmdVn: '2099-12-31', entries, editReason: 'Đối chiếu sổ lớp' });
    const revoke = (code: string) => pool.query(`DELETE FROM role_permissions rp USING roles r,permissions p
      WHERE rp.role_id=r.id AND rp.permission_id=p.id AND r.code='TEACHER' AND p.code=$1`, [code]);
    try {
      await revoke('attendance.update');
      expect(await mark([present]), 204);
      expect(await mark([{ ...present, status: 'Late' }]), 403);
      expect(await mark([present, { studentId: bob.id, status: 'Late' }]), 204);
      await seedRolePermissions(pool);
      await revoke('attendance.create');
      expect(await mark([{ ...present, status: 'Late' }]), 204);
      const empty = await session(mine, 4, -2);
      expect(await call('/attendance', { sessionId: empty, todayYmdVn: '2099-12-31', entries: [present] }), 403);
    } finally {
      await seedRolePermissions(pool);
    }
  });
  await t.test('student overview joins teaching, published materials and requests for the authenticated student', async () => {
    await pool.query(`INSERT INTO learning_materials(code,slug,title,file_type,file_url,access_scope,class_id,status)
      VALUES('PORTAL-YES','portal-yes','Class PDF','PDF','/materials/class.pdf','BY_CLASS',$1,'PUBLISHED'),
      ('PORTAL-OTHER','portal-other','Other class','PDF','/materials/other.pdf','BY_CLASS',$2,'PUBLISHED'),
      ('PORTAL-DRAFT','portal-draft','Draft','PDF','/materials/draft.pdf','BY_CLASS',$1,'DRAFT')`, [mine, foreign]);
    const request = expect(await api('/support-requests', alice.token, { type: 'hold', reason: 'Việc gia đình',
      content: 'Xin bảo lưu một tháng', contact: '0987666611' }, true), 201);
    const overview = expect(await portal(alice.token));
    assert.equal(overview.classInfo.id, mine);
    assert.equal(overview.classInfo.totalSessions, overview.lessons.length);
    assert.equal(overview.enrollments[0].studentId, alice.id);
    const lesson = overview.lessons.find((row: any) => row.id === day);
    assert.equal(lesson.weekIndex, 0);
    assert.equal(lesson.lcContent, 'Listening');
    assert.equal(lesson.resources[0].url, 'https://example.test/unit');
    assert.deepEqual(overview.generalResources.map((row: any) => row.title), ['Class PDF']);
    assert.equal(overview.attendance.find((row: any) => row.lessonId === day).status, 'absent');
    assert.equal(overview.attendance.find((row: any) => row.lessonId === tomorrow).status, 'none');
    assert.equal(overview.assignments.find((row: any) => row.code === 'HW-11').submission.teacherFeedback, 'Tốt');
    const demo = overview.assignments.find((row: any) => row.code === 'DEMO11');
    assert.equal(demo.submission.demoScores.total, 660);
    assert.equal(demo.submission.isConfirmedByTeacher, true);
    assert.equal(demo.isOverdue, false);
    assert.equal(overview.examResults.midTerm.totalScore, 30);
    assert.equal(overview.supportRequests[0].id, request.id);
    assert.equal(overview.supportRequests[0].content, 'Xin bảo lưu một tháng');
    const other = expect(await portal(bob.token, '?studentId=' + alice.id));
    assert.equal(other.student.id, bob.id);
    assert.equal(other.attendance.find((row: any) => row.lessonId === day).status, 'none');
    assert.ok(other.assignments.every((row: any) => row.code !== 'DEMO11' && row.submission.studentId === bob.id));
    assert.deepEqual(other.assessmentGrades, []);
    assert.deepEqual(other.supportRequests, []);
    assert.equal(other.examResults.midTerm, null);
  });
});
