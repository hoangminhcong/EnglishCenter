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

const schema = 'accounting_test_' + randomUUID().replaceAll('-', '');
const enabled = Boolean(process.env.TEST_DATABASE_URL);
const root = '/staff/accounting', portal = '/students/me/tuition-overview';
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
async function api(path: string, method = 'GET', body?: object, token?: string, key?: string, client = false) {
  const response = await fetch(base + path, {
    method, headers: {
      'Content-Type': 'application/json', Origin: client ? 'http://localhost:5173' : 'http://localhost:5174',
      ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(key ? { 'Idempotency-Key': key } : {})
    }, ...(body ? { body: JSON.stringify(body) } : {})
  });
  const json = await response.json();
  return { status: response.status, data: json.data, error: json.error };
}
test('accounting endpoints require authentication', async () => {
  assert.equal((await api(portal)).status, 401);
  for (const url of ['dashboard', 'receivables', 'receivables/id', 'unbilled-enrollments', 'transactions', 'receipts', 'refunds', 'reports'])
    assert.equal((await api(root + '/' + url)).status, 401);
  for (const url of ['receivables', 'receivables/id/cancel', 'payments', 'payments/id/confirm', 'payments/id/void', 'receipts', 'refunds', 'refunds/id/status'])
    assert.equal((await api(root + '/' + url, 'POST', {})).status, 401);
});
test('accounting ledger through the staff and student HTTP APIs', { skip: !enabled && 'Set TEST_DATABASE_URL' }, async t => {
  const actor = randomUUID(), branch = randomUUID(), otherBranch = randomUUID(), course = randomUUID(), oldClass = randomUUID(), newClass = randomUUID();
  const password = 'LedgerLocal#123', hash = await hashPassword(password);
  await pool.query(`INSERT INTO branches(id,code,name,short_label,address,district,city,phone) VALUES
    ($1,'hn','Hà Nội','HN','','','',''),($2,'dn','Đà Nẵng','DN','','','','')`, [branch, otherBranch]);
  await pool.query("INSERT INTO roles(code,name,portal_type) VALUES('ACCOUNTANT','Kế toán','STAFF'),('STUDENT','Học viên','CLIENT')");
  await seedRolePermissions(pool);
  await pool.query("INSERT INTO user_accounts(id,username,email,password_hash,account_type) VALUES($1,'cashier','cash@example.test',$2,'STAFF')", [actor, hash]);
  await pool.query(`INSERT INTO employee_profiles(user_id,employee_code,full_name,phone,email,profile_type,branch_id,department_id)
    SELECT $1,'KT01','Thu Ngân','0900000000','cash@example.test','EMPLOYEE',$2,id FROM departments WHERE code='dept-accounting'`, [actor, branch]);
  await pool.query("INSERT INTO user_role_assignments(user_id,role_id,scope_type,scope_ids) SELECT $1,id,'BRANCH',ARRAY[$2::uuid] FROM roles WHERE code='ACCOUNTANT'", [actor, branch]);
  const login = await api('/auth/login', 'POST', { identifier: 'cashier', password });
  assert.equal(login.status, 200, JSON.stringify(login.error));
  const token = login.data.accessToken;
  const call = (path: string, method = 'GET', body?: object, key?: string) => api(root + path, method, body, token, key);
  async function learner(username: string, phone: string) {
    const email = username + '@example.test';
    const reg = await api('/auth/register', 'POST', { username, email, fullName: 'Học viên ' + username, phone, password }, undefined, undefined, true);
    assert.equal(reg.status, 201, JSON.stringify(reg.error));
    const s = (await pool.query('UPDATE student_profiles SET branch_id=$2 WHERE user_id=$1 RETURNING id', [reg.data.user.id, branch])).rows[0].id;
    const auth = await api('/auth/login', 'POST', { identifier: username, password }, undefined, undefined, true);
    assert.equal(auth.status, 200, JSON.stringify(auth.error));
    return { id: s, token: auth.data.accessToken };
  }
  const student = await learner('learner09', '0981234567'), other = await learner('unused09', '0987654321');
  await pool.query("INSERT INTO course_catalogs(id,code,slug,name,target_score_label,status,listed_tuition_vnd) VALUES($1,'LR','lr','TOEIC','650','ACTIVE',9000000)", [course]);
  await pool.query(`INSERT INTO classes(id,class_code,class_name,course_id,branch_id,start_date,study_days,start_time,end_time,status)
    VALUES($1,'OLD','Lớp cũ',$3,$4,'2080-03-01','Thứ 2','17:00','18:00','OPEN'),($2,'NEW','Lớp mới',$3,$4,'2080-04-01','Thứ 3','17:00','18:00','OPEN')`, [oldClass, newClass, course, branch]);
  async function enrollment(studentId: string, status = 'ACTIVE', previous?: string, exemption?: string) {
    return (await pool.query(`INSERT INTO enrollments(student_id,course_id,class_id,branch_id,agreed_tuition_vnd,listed_tuition_snapshot_vnd,
      discount_snapshot_vnd,status,previous_enrollment_id,billing_exemption_reason) VALUES($1,$2,$3,$4,800000,1000000,200000,$5,$6,$7) RETURNING id`,
      [studentId, course, previous ? newClass : oldClass, branch, status, previous, exemption])).rows[0].id as string;
  }
  const origin = await enrollment(student.id, 'TRANSFERRED');
  await enrollment(student.id, 'ACTIVE', origin, 'TRANSFER');
  const form = { enrollmentId: origin, dueDate: '2080-04-30', discountAmountVnd: 200000, discountReason: 'Ưu đãi đã chốt' };
  const overview = (who = student.token) => api(portal, 'GET', undefined, who, undefined, true);
  let billId: string, paymentId: string, receiptId: string, refundId: string, cashId: string;
  const payment = (amountVnd: number, extra = {}) => ({
    receivableId: billId, amountVnd, paymentMethod: 'bank_transfer', payerName: 'Người nộp',
    paidDate: '2080-03-31', bankName: 'Ngân hàng', referenceCode: ' ref-01 ', markAsConfirmed: false, issueReceiptImmediately: false, ...extra
  });
  const refund = (amountVnd: number) => ({ originalTransactionId: paymentId, amountVnd, paymentMethod: 'cash', reason: 'Hoàn một phần học phí' });
  const filters = 'courseId=ALL&classId=ALL&branchId=ALL&paymentMethod=ALL&transactionStatus=ALL';
  await t.test('bill the original enrollment once after a transfer, retaining its tuition and current class', async () => {
    assert.deepEqual((await overview()).data.items, []);
    assert.equal((await api(portal, 'GET', undefined, token)).status, 403);
    assert.equal((await api(root + '/receivables', 'GET', undefined, student.token)).status, 403);
    assert.equal((await call('/receivables', 'POST', { ...form, enrollmentId: randomUUID() })).status, 404);
    const options = (await call('/unbilled-enrollments')).data;
    assert.equal(options.length, 1);
    assert.equal(options[0].enrollmentId, origin);
    assert.equal(options[0].classId, newClass);
    assert.equal(options[0].listedTuitionVnd, 1000000);
    assert.equal((await call('/receivables', 'POST', { ...form, discountAmountVnd: 1000000 })).status, 400);
    const pair = await Promise.all([call('/receivables', 'POST', form), call('/receivables', 'POST', form)]);
    assert.deepEqual(pair.map(r => r.status).sort(), [201, 409], JSON.stringify(pair));
    const bill = pair.find(r => r.status === 201)!.data;
    billId = bill.id;
    assert.equal(bill.totalReceivableVnd, 800000);
    assert.equal(bill.classCode, 'NEW');
    assert.equal(bill.derivedStatus, 'Unpaid');
    assert.deepEqual((await call('/unbilled-enrollments')).data, []);
    assert.equal((await overview()).data.totalRemainingVnd, 800000);
  });
  await t.test('bank reference uniqueness, reservations, confirmation and immutable single receipt', async () => {
    assert.equal((await call('/payments', 'POST', payment(1, { referenceCode: ' ' }))).status, 422);
    const pair = await Promise.all([call('/payments', 'POST', payment(600000)), call('/payments', 'POST', payment(600000, { referenceCode: 'REF02' }))]);
    assert.deepEqual(pair.map(r => r.status).sort(), [201, 400], JSON.stringify(pair));
    const p = pair.find(r => r.status === 201)!.data.transaction;
    paymentId = p.id;
    assert.equal(p.status, 'PendingVerification');
    assert.equal((await call('/payments', 'POST', payment(100, { referenceCode: p.bankTransferMeta.referenceCode.toLowerCase() }))).status, 409);
    assert.equal((await call('/receivables/' + billId + '/cancel', 'POST', { reason: 'Sai hồ sơ' })).status, 409);
    assert.equal((await call('/receipts', 'POST', { transactionId: paymentId })).status, 409);
    assert.equal((await overview()).data.items[0].pendingVerificationVnd, 600000);
    const confirmations = await Promise.all([call('/payments/' + paymentId + '/confirm', 'POST'), call('/payments/' + paymentId + '/confirm', 'POST', {})]);
    assert.deepEqual(confirmations.map(r => r.status).sort(), [200, 409]);
    assert.equal((await call('/receipts')).data.eligibleConfirmedTransactions[0].id, paymentId);
    const issue = () => call('/receipts', 'POST', { transactionId: paymentId, reasonContent: 'Học phí tháng 4' });
    const receipts = await Promise.all([issue(), issue()]);
    assert.deepEqual(receipts.map(r => r.status).sort(), [201, 409], JSON.stringify(receipts));
    receiptId = receipts.find(r => r.status === 201)!.data.id;
    await pool.query("UPDATE student_profiles SET full_name='Tên đã đổi' WHERE id=$1", [student.id]);
    assert.equal((await call('/receipts')).data.receipts[0].studentName, 'Học viên learner09');
    const mine = (await overview()).data;
    assert.equal(mine.totalRemainingVnd, 200000);
    assert.equal(mine.items[0].receipts[0].id, receiptId);
    assert.equal(mine.items[0].receipts[0].cashierUserId, undefined);
    assert.deepEqual((await overview(other.token)).data.items, []);
  });
  await t.test('cash retries do not duplicate money or receipts; void preserves audit and reopens the balance', async () => {
    const input = payment(50000, { paymentMethod: 'cash', issueReceiptImmediately: true });
    await pool.query("DELETE FROM role_permissions WHERE permission_id=(SELECT id FROM permissions WHERE code='finance.receipts.create') AND role_id=(SELECT id FROM roles WHERE code='ACCOUNTANT')");
    assert.equal((await call('/payments', 'POST', input, 'cash-1')).status, 403);
    await seedRolePermissions(pool);
    const pair = await Promise.all([call('/payments', 'POST', input, 'cash-1'), call('/payments', 'POST', input, 'cash-1')]);
    assert.deepEqual(pair.map(r => r.status), [201, 201], JSON.stringify(pair));
    cashId = pair[0]!.data.transaction.id;
    assert.equal(pair[1]!.data.transaction.id, cashId);
    assert.equal(pair[1]!.data.receipt.id, pair[0]!.data.receipt.id);
    assert.equal((await call('/payments', 'POST', { ...input, amountVnd: 70000 }, 'cash-1')).status, 409);
    assert.equal((await overview()).data.totalPaidConfirmedVnd, 650000);
    const voided = await call('/payments/' + cashId + '/void', 'POST', { voidReason: 'Ghi nhầm tiền mặt' });
    assert.equal(voided.data.status, 'Voided');
    assert.equal((await call('/receipts')).data.receipts.find((r: { transactionId: string }) => r.transactionId === cashId).isVoided, true);
    assert.equal((await overview()).data.items[0].receipts.length, 1);
    assert.equal((await overview()).data.totalPaidConfirmedVnd, 600000);
    const details = (await call('/receivables/' + billId)).data;
    assert.equal(details.receipts.length, 2);
    assert.equal(details.transactions.length, 2);
    assert.equal(details.receivable.transactionsCount, 2);
  });
  await t.test('refund reservations, approval scope and completion affect net collections exactly once', async () => {
    const pair = await Promise.all([call('/refunds', 'POST', refund(350000), 'refund-A'), call('/refunds', 'POST', refund(350000), 'refund-B')]);
    assert.deepEqual(pair.map(r => r.status).sort(), [201, 400], JSON.stringify(pair));
    const i = pair.findIndex(r => r.status === 201);
    refundId = pair[i]!.data.id;
    assert.equal(pair[i]!.data.status, 'PendingApproval');
    assert.equal((await call('/refunds', 'POST', refund(350000), i === 0 ? 'refund-A' : 'refund-B')).data.id, refundId);
    assert.equal((await call('/payments/' + paymentId + '/void', 'POST', { voidReason: 'Hủy' })).status, 409);
    const move = (toStatus: string, extra = {}) => call('/refunds/' + refundId + '/status', 'POST', { refundId, toStatus, ...extra });
    assert.equal((await move('Completed')).status, 409);
    assert.equal((await move('Rejected')).status, 400);
    assert.equal((await move('Approved', { refundId: randomUUID() })).status, 400);
    await pool.query("DELETE FROM role_permissions WHERE permission_id=(SELECT id FROM permissions WHERE code='finance.refunds.approve') AND role_id=(SELECT id FROM roles WHERE code='ACCOUNTANT')");
    assert.equal((await move('Approved')).status, 403);
    await seedRolePermissions(pool);
    assert.equal((await move('Approved', { reviewNote: 'Đã duyệt' })).data.reviewedByUserId, actor);
    const done = await Promise.all([move('Completed', { reviewNote: 'Đã chi' }), move('Completed', { reviewNote: 'Đã chi' })]);
    assert.deepEqual(done.map(r => r.status).sort(), [200, 409], JSON.stringify(done));
    const b = (await call('/receivables')).data[0];
    assert.equal(b.refundedCompletedVnd, 350000);
    assert.equal(b.netCollectedVnd, 250000);
    assert.equal(b.remainingVnd, 200000);
    assert.equal((await overview()).data.items[0].refundedCompletedVnd, 350000);
  });
  await t.test('reports and dashboard use Vietnam dates, gross collections and completed refund dates', async () => {
    const dashboard = await call('/dashboard?period=today&today=2080-03-31');
    assert.equal(dashboard.status, 200, JSON.stringify(dashboard.error));
    assert.equal(dashboard.data.kpis.collectedInPeriodVnd, 600000);
    assert.equal(dashboard.data.kpis.transactionsInPeriodCount, 1);
    assert.equal(dashboard.data.dailyRevenueSeries.at(-1).value, 600);
    const summary = (await call('/reports?fromDate=&toDate=&' + filters)).data;
    assert.equal(summary.netCollectedVnd, 250000);
    assert.equal(summary.byCourseRows[0].refundedVnd, 350000);
    assert.equal(summary.byBranchRows[0].branchId, 'hn');
    assert.ok(summary.auditLogs.some((l: { action: string }) => l.action === 'voided'));
    const march = (await call('/reports?fromDate=2080-03-31&toDate=2080-03-31&' + filters)).data;
    assert.equal(march.totalCollectedVnd, 600000);
    assert.equal(march.totalRefundedVnd, 0);
    assert.equal((await call('/reports?fromDate=2080-04-01&toDate=2080-03-01&' + filters)).status, 422);
    const ledger = (await call('/transactions')).data;
    assert.equal(ledger.transactions.length, 2);
    assert.ok(ledger.auditLogs.length >= 8);
    assert.equal((await call('/refunds')).data.length, 1);
  });
  await t.test('posted legacy balances survive additional installments and a Vietnam day boundary', async () => {
    const legacy = await enrollment(other.id);
    const old = (await pool.query(`INSERT INTO receivables(student_id,enrollment_id,course_id,class_id,branch_id,listed_tuition_vnd,
      total_receivable_vnd,paid_confirmed_vnd,due_date,status,created_by_user_id)
      VALUES($1,$2,$3,$4,$5,100000,100000,60000,'2078-03-01','PARTIALLY_PAID',$6) RETURNING id`,
      [other.id, legacy, course, oldClass, branch, actor])).rows[0].id;
    assert.equal((await call('/payments', 'POST', payment(41000, { receivableId: old, paymentMethod: 'cash' }))).status, 400);
    const installment = await call('/payments', 'POST', payment(40000, { receivableId: old, paymentMethod: 'cash', paidDate: '' }), 'legacy');
    assert.equal(installment.status, 201, JSON.stringify(installment.error));
    assert.equal((await overview(other.token)).data.totalPaidConfirmedVnd, 100000);
    const id = installment.data.transaction.id;
    await pool.query("UPDATE payment_transactions SET paid_at='2078-03-01 17:01:00+00' WHERE id=$1", [id]);
    const day = (await call('/dashboard?period=today&today=2078-03-02')).data;
    assert.equal(day.kpis.collectedTodayVnd, 40000);
    assert.equal(day.dailyRevenueSeries.at(-1).value, 40);
    assert.equal((await call('/payments/' + id + '/void', 'POST', { voidReason: 'Điều chỉnh' })).status, 200);
    assert.equal((await overview(other.token)).data.totalPaidConfirmedVnd, 60000);
  });
  await t.test('cancelled unpaid bills can be replaced and branch scope applies to reads, writes and aggregates', async () => {
    const extra = await enrollment(other.id);
    const create = () => call('/receivables', 'POST', { ...form, enrollmentId: extra });
    const initial = await create();
    assert.equal(initial.status, 201, JSON.stringify(initial.error));
    const cancelled = await call('/receivables/' + initial.data.id + '/cancel', 'POST', { reason: 'Lập nhầm' });
    assert.equal(cancelled.data.derivedStatus, 'Cancelled');
    assert.equal((await create()).status, 201);
    await pool.query('UPDATE user_role_assignments SET scope_ids=ARRAY[$2::uuid] WHERE user_id=$1', [actor, otherBranch]);
    assert.deepEqual((await call('/receivables')).data, []);
    assert.deepEqual((await call('/transactions')).data, { transactions: [], auditLogs: [] });
    assert.deepEqual((await call('/receipts')).data, { receipts: [], eligibleConfirmedTransactions: [] });
    assert.deepEqual((await call('/refunds')).data, []);
    const outsideScope = await enrollment(other.id);
    assert.equal((await call('/receivables', 'POST', { ...form, enrollmentId: outsideScope })).status, 403);
    assert.equal((await call('/receivables/' + billId)).status, 404);
    assert.equal((await call('/payments', 'POST', payment(1))).status, 404);
    assert.equal((await call('/dashboard')).data.kpis.totalOutstandingDebtVnd, 0);
    assert.deepEqual((await call('/reports?fromDate=&toDate=&' + filters)).data.auditLogs, []);
  });
});
