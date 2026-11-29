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

const schema = 'reporting_test_' + randomUUID().replaceAll('-', '');
const enabled = Boolean(process.env.TEST_DATABASE_URL);
const dashboard = '/staff/dashboard/overview';
const summary = '/staff/reports/summary';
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
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = 'http://127.0.0.1:' + address.port + '/api/v1';
});
after(async () => {
  if (server?.listening) await new Promise<void>(resolve => server.close(() => resolve()));
  try { if (enabled) await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
  finally { await pool.end(); }
});

async function api(path: string, expected: number, token?: string, body?: object) {
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { Origin: 'http://localhost:5174', 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body && JSON.stringify(body)
  });
  const json = await response.json();
  assert.equal(response.status, expected, JSON.stringify(json.error));
  return json.data;
}

test('phase 17 staff routes require authentication', async () => {
  await api(dashboard + '?period=3m', 401);
  await api(summary + '?period=6m&branchId=ALL', 401);
});

test('reporting aggregates persisted data by Vietnam month and granted scope', { skip: !enabled && 'Set TEST_DATABASE_URL' }, async t => {
  const north = randomUUID(), south = randomUUID(), course = randomUUID();
  await pool.query(`INSERT INTO branches(id,code,name,short_label,address,district,city,phone)
    VALUES($1,'north','North','N','','','',''),($2,'south','South','S','','','','')`, [north, south]);
  await pool.query(`INSERT INTO course_catalogs(id,code,slug,name,target_score_label,status)
    VALUES($1,'R17','reports17','TOEIC 17','650','ACTIVE')`, [course]);
  await pool.query(`INSERT INTO roles(code,name,portal_type) VALUES('ADMIN','Admin','STAFF'),('ACADEMIC','Giáo vụ','STAFF')`);
  await seedRolePermissions(pool);
  await pool.query(`INSERT INTO role_permissions(role_id,permission_id) SELECT r.id,p.id FROM roles r CROSS JOIN permissions p
    WHERE r.code='ACADEMIC' AND p.code='dashboard.view'`);
  const password = 'ReportingLocal#123';
  const hash = await hashPassword(password);
  async function staff(name: string, role: string, branch: string, scope: string, department: string) {
    const user = randomUUID();
    await pool.query(`INSERT INTO user_accounts(id,username,email,password_hash,account_type)
      VALUES($1,$2,$3,$4,'STAFF')`, [user, name, name + '@example.test', hash]);
    const { id: employee } = (await pool.query(`INSERT INTO employee_profiles(user_id,employee_code,full_name,phone,email,profile_type,branch_id,department_id)
      SELECT $1,$2,$2,'0987654321',$3,'EMPLOYEE',$4,id FROM departments WHERE code=$5 RETURNING id`,
      [user, name, name + '@example.test', branch, department])).rows[0];
    await pool.query(`INSERT INTO user_role_assignments(user_id,role_id,scope_type,scope_ids)
      SELECT $1,id,$3::varchar,CASE WHEN $3::varchar='BRANCH' THEN ARRAY[$4::uuid] ELSE '{}'::uuid[] END FROM roles WHERE code=$2`,
      [user, role, scope, branch]);
    const login = await api('/auth/login', 200, undefined, { identifier: name, password });
    return { user, employee, token: login.accessToken as string };
  }
  const admin = await staff('global17', 'ADMIN', south, 'ALL', 'dept-academic');
  const scoped = await staff('branch17', 'ADMIN', north, 'BRANCH', 'dept-teaching');
  const dashboardOnly = await staff('limited17', 'ACADEMIC', north, 'BRANCH', 'dept-teaching');
  async function data(branch: string, actor: typeof admin, label: string, paid: number, attendanceStatus: string) {
    const { id: student } = (await pool.query(`INSERT INTO student_profiles(full_name,phone,branch_id,status,created_by_user_id)
      VALUES($1,'0987654321',$2,'STUDYING',$3) RETURNING id`, [label, branch, actor.user])).rows[0];
    const { id: cls } = (await pool.query(`INSERT INTO classes(class_code,class_name,course_id,branch_id,teacher_id,start_date,study_days,start_time,end_time,status)
      VALUES($1,$1,$2,$3,$4,'2020-01-01','Thứ 2','17:00','18:00','ONGOING') RETURNING id`, [label, course, branch, actor.employee])).rows[0];
    const { id: enrollment } = (await pool.query(`INSERT INTO enrollments(student_id,course_id,class_id,branch_id)
      VALUES($1,$2,$3,$4) RETURNING id`, [student, course, cls, branch])).rows[0];
    const { id: session } = (await pool.query(`INSERT INTO schedule_sessions(class_id,session_number,session_date,start_time,end_time,official_title)
      VALUES($1,1,(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,'17:00','18:00','TOEIC') RETURNING id`, [cls])).rows[0];
    await pool.query('INSERT INTO attendance_records(session_id,class_id,student_id,status) VALUES($1,$2,$3,$4)', [session, cls, student, attendanceStatus]);
    const { id: bill } = (await pool.query(`INSERT INTO receivables(student_id,enrollment_id,course_id,class_id,branch_id,
      listed_tuition_vnd,total_receivable_vnd,due_date,created_by_user_id) VALUES($1,$2,$3,$4,$5,10000000,10000000,'2020-01-01',$6) RETURNING id`,
      [student, enrollment, course, cls, branch, actor.user])).rows[0];
    const { id: payment } = (await pool.query(`INSERT INTO payment_transactions(receivable_id,student_id,amount_vnd,payment_method,payer_name,recorded_by_user_id,status)
      VALUES($1,$2,$3,'CASH','Student',$4,'CONFIRMED'),($1,$2,1000000,'BANK_TRANSFER','Student',$4,'PENDING_VERIFICATION') RETURNING id`,
      [bill, student, paid, actor.user])).rows[0];
    return { student, cls, bill, payment };
  }
  const first = await data(north, scoped, 'R-N', 4_000_000, 'PRESENT');
  const second = await data(south, admin, 'R-S', 2_000_000, 'UNEXCUSED');
  await pool.query(`INSERT INTO refund_records(receivable_id,original_transaction_id,student_id,amount_vnd,payment_method,reason,status,requested_by_user_id,completed_at)
    VALUES($1,$2,$3,500000,'CASH','Refund','COMPLETED',$4,now()),($1,$2,$3,1000000,'CASH','Pending','REQUESTED',$4,NULL)`,
    [first.bill, first.payment, first.student, scoped.user]);
  const { id: testId } = (await pool.query(`INSERT INTO test_definitions(code,slug,title,collection_group,difficulty_label,attempts_count,status)
    VALUES('R17-1','r17-1','Bài 17','Bộ 17','Cơ bản',99,'PUBLISHED') RETURNING id`)).rows[0];
  const { id: version } = (await pool.query(`INSERT INTO test_versions(test_id,version_number,version_code,total_questions,status)
    VALUES($1,1,'V1',12,'PUBLISHED') RETURNING id`, [testId])).rows[0];
  const old = "(date_trunc('month',now() AT TIME ZONE 'Asia/Ho_Chi_Minh')-interval '4 months')";
  await pool.query(`INSERT INTO test_attempts(student_id,test_id,test_version_id,selected_duration_minutes,deadline_at,started_at,guest_session_hash)
    VALUES($1,$3,$4,15,now(),now(),NULL),($2,$3,$4,15,now(),now(),NULL),
    (NULL,$3,$4,15,now(),now(),'guest17'),($1,$3,$4,15,now(),${old} AT TIME ZONE 'Asia/Ho_Chi_Minh',NULL)`,
    [first.student, second.student, testId, version]);
  await pool.query(`INSERT INTO schedule_sessions(class_id,session_number,session_date,start_time,end_time,official_title)
    VALUES($1,2,${old}::date,'17:00','18:00','TOEIC')`, [first.cls]);
  await pool.query(`INSERT INTO attendance_records(session_id,class_id,student_id,status)
    SELECT id,$1,$2,'UNEXCUSED' FROM schedule_sessions WHERE class_id=$1 AND session_number=2`, [first.cls, first.student]);

  await t.test('dashboard hides ungranted metrics and intersects section and dashboard scope', async () => {
    await api(dashboard, 422, admin.token);
    await api(dashboard + '?period=12m', 422, admin.token);
    assert.deepEqual(await api(dashboard + '?period=3m', 200, dashboardOnly.token), {
      kpis: [], studentsByCourse: [], classStatusBreakdown: [], monthlyEnrollments6M: [], monthlyRevenueMln6M: []
    });
    await api(summary + '?branchId=ALL&period=3m', 403, dashboardOnly.token);
    const all = await api(dashboard + '?period=3m', 200, admin.token);
    const limited = await api(dashboard + '?period=3m', 200, scoped.token);
    assert.equal(all.monthlyEnrollments6M.at(-1).value, 2);
    assert.equal(all.monthlyRevenueMln6M.at(-1).value, 5.5);
    assert.equal(limited.monthlyEnrollments6M.at(-1).value, 1);
    assert.equal(limited.monthlyRevenueMln6M.at(-1).value, 3.5);
    assert.equal(limited.studentsByCourse[0].value, 1);
    assert.equal(limited.classStatusBreakdown[0].count, 1);
    assert.equal(limited.kpis.find((row: any) => row.id === 'kpi-enrollment').value, '1 lượt');
    assert.ok(all.kpis.some((row: any) => row.id === 'kpi-courses'));
    assert.ok(!limited.kpis.some((row: any) => row.id === 'kpi-courses'));

    await pool.query(`INSERT INTO user_role_assignments(user_id,role_id,scope_type,scope_ids)
      SELECT $1,id,'BRANCH',ARRAY[$2::uuid] FROM roles WHERE code='ACADEMIC'`, [admin.user, north]);
    await pool.query(`DELETE FROM role_permissions rp USING roles r,permissions p
      WHERE rp.role_id=r.id AND rp.permission_id=p.id AND r.code='ADMIN' AND p.code='dashboard.view'`);
    const crossed = await api(dashboard + '?period=3m', 200, admin.token);
    assert.equal(crossed.monthlyEnrollments6M.at(-1).value, 1);
    assert.equal(crossed.monthlyRevenueMln6M.at(-1).value, 3.5);
    assert.equal((await api(summary + '?branchId=ALL&period=3m', 200, admin.token)).enrollmentTrend6M.at(-1).value, 2);
  });

  await t.test('branch filters, dates, refunds and actual online attempts remain isolated', async () => {
    const report = (branch: string, period: string, token: string, status = 200) =>
      api(`${summary}?branchId=${branch}&period=${period}`, status, token);
    await api(summary + '?period=6m', 422, admin.token);
    await report('unknown', '6m', admin.token, 400);
    await report('south', '6m', scoped.token, 403);
    const three = await report('ALL', '3m', scoped.token);
    const six = await report(north, '6m', scoped.token);
    const all = await report('ALL', '6m', admin.token);
    assert.deepEqual(three.attendanceByBranch, [{ label: 'N', value: 100, formattedValue: '100%' }]);
    assert.deepEqual(six.attendanceByBranch, [{ label: 'N', value: 50, formattedValue: '50%' }]);
    assert.deepEqual(all.attendanceByBranch.map((row: any) => row.value), [50, 0]);
    assert.equal(three.revenueByMonth6M.at(-1).value, 3.5);
    assert.equal(three.enrollmentTrend6M.at(-1).value, 1);
    assert.deepEqual(three.topTestsTable, [{ id: testId, code: 'R17-1', title: 'Bài 17', attempts: 1,
      totalQuestions: 12, versionNumber: 1, status: 'published' }]);
    assert.equal(six.testOnlineAttemptsByCollection[0].value, 2);
    assert.equal(all.topTestsTable[0].attempts, 4);
    assert.equal((await report('north', '6m', admin.token)).topTestsTable[0].attempts, 2);
    for (const scope of ['OWN', 'TEAM']) {
      await pool.query("UPDATE user_role_assignments SET scope_type=$1,scope_ids='{}' WHERE user_id=$2", [scope, scoped.user]);
      const narrowed = await report('ALL', '3m', scoped.token);
      assert.equal(narrowed.enrollmentTrend6M.at(-1).value, 1);
      assert.equal(narrowed.topTestsTable[0].attempts, 1);
    }
  });
});
