import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { app } from '../../src/app.ts';
import { inTransaction, pool } from '../../src/config/db.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { seedRolePermissions } from '../../src/db/seeds/role-permissions.ts';
import { hashPassword } from '../../src/shared/utils/crypto.ts';
import { create as createStaff } from '../../src/modules/staff-accounts/staff-accounts.service.ts';
import { createBody } from '../../src/modules/staff-accounts/staff-accounts.schema.ts';

test('Staff management HTTP, authorization and actual SMTP delivery', {
  skip: !process.env.TEST_DATABASE_URL && 'Set TEST_DATABASE_URL for PostgreSQL integration tests',
}, async t => {
  await runMigrations();
  const suffix = randomUUID().slice(0, 8);
  const code = 'stf-' + suffix;
  const branchId = randomUUID();
  const adminId = randomUUID();
  const pwd = 'Working#12345';
  const adminName = 'adm.' + suffix;
  const created = new Set<string>([adminId]);
  const emails: string[] = [];
  let rejectMail = false;
  const smtp = createServer(socket => {
    socket.write('220 localhost ESMTP\r\n');
    let data: string[] | undefined;
    const lines = createInterface({ input: socket });
    lines.on('line', line => {
      if (data) {
        if (line !== '.') { data.push(line); return; }
        if (!rejectMail) emails.push(data.join('\r\n'));
        data = undefined;
        socket.write(rejectMail ? '451 Delivery failed\r\n' : '250 Delivered\r\n');
      } else if (line === 'DATA') {
        data = [];
        socket.write('354 Send message\r\n');
      } else if (line === 'QUIT') socket.end('221 Bye\r\n');
      else socket.write('250 OK\r\n');
    });
  }).listen(0, '127.0.0.1');
  await once(smtp, 'listening');
  const smtpAddr = smtp.address();
  assert.ok(smtpAddr && typeof smtpAddr === 'object');
  process.env.SMTP_URL = 'smtp://127.0.0.1:' + smtpAddr.port;
  process.env.MAIL_FROM = 'test@example.test';
  process.env.PASSWORD_LINK_URL = 'https://portal.example.test/reset-password';
  const http = app.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const addr = http.address();
  assert.ok(addr && typeof addr === 'object');
  const base = 'http://127.0.0.1:' + addr.port + '/api/v1';
  async function call(path: string, method = 'GET', token?: string, body?: object) {
    const res = await fetch(base + path, {
      method, headers: {
        'Content-Type': 'application/json', Origin: 'http://localhost:5174',
        ...(token ? { Authorization: 'Bearer ' + token } : {})
      }, ...(body ? { body: JSON.stringify(body) } : {})
    });
    return { status: res.status, ...await res.json() };
  }
  const login = (identifier: string, password: string) => call('/auth/login', 'POST', undefined, { identifier, password });
  const path = '/staff/users';
  const seedPhone = String(randomInt(100000, 999999));
  let seq = 0;
  function input(tag: string, invite = false) {
    const username = tag + '.' + suffix;
    const email = username + '@example.test';
    return {
      profile: {
        profileType: 'EMPLOYEE', employeeCode: username, fullName: 'Nhân sự ' + tag, phone: '09' + seedPhone + String(++seq).padStart(2, '0'),
        email, departmentId: 'dept-sales', branchId: code
      },
      account: {
        username, loginEmail: email, provisioningMethod: invite ? 'INVITE_LINK' : 'TEMPORARY_PASSWORD',
        ...(invite ? {} : { temporaryPassword: pwd, confirmTemporaryPassword: pwd }), initialStatus: 'ACTIVE', mustChangePasswordOnFirstLogin: false
      },
      authorization: { role: 'SALES', scopeType: 'OWN', scopeIds: [] as string[] }
    };
  }
  function mailToken() {
    const raw = emails.at(-1)!;
    const body = raw.slice(raw.indexOf('\r\n\r\n') + 4);
    const text = /Content-Transfer-Encoding: base64/i.test(raw)
      ? Buffer.from(body, 'base64').toString('utf8') : body.replace(/=\r\n/g, '').replace(/=3D/g, '=');
    return new URL(text.match(/https:\/\/portal\.example\.test\/reset-password\?[^\s]+/)![0]).searchParams.get('token')!;
  }
  try {
    await inTransaction(async db => {
      await db.query(`INSERT INTO roles(code,name,portal_type) VALUES ('ADMIN','Admin','STAFF'),('SALES','Sales','STAFF'),
        ('ACADEMIC','Academic','STAFF'),('TEACHER','Teacher','STAFF'),('ACCOUNTANT','Accountant','STAFF') ON CONFLICT DO NOTHING`);
      await seedRolePermissions(db);
      await db.query(`INSERT INTO branches(id,code,name,short_label,address,district,city,phone)
        VALUES ($1,$2,'Test','Test','HN','','','0900000000')`, [branchId, code]);
      await db.query(`INSERT INTO user_accounts(id,username,email,password_hash,account_type,provisioning_method)
        VALUES($1,$2,$3,$4,'STAFF','TEMPORARY_PASSWORD')`, [adminId, adminName, adminName + '@example.test', await hashPassword(pwd)]);
      await db.query(`INSERT INTO employee_profiles(user_id,employee_code,full_name,phone,email,profile_type,branch_id,department_id)
        SELECT $1,$2,'Admin test','0900000000',$3,'EMPLOYEE',$4,id FROM departments WHERE code='dept-board'`,
        [adminId, adminName, adminName + '@example.test', branchId]);
      await db.query("INSERT INTO user_role_assignments(user_id,role_id,scope_type) SELECT $1,id,'ALL' FROM roles WHERE code='ADMIN'", [adminId]);
    });
    const token = (await login(adminName, pwd)).data.accessToken;
    assert.ok(token);
    const sale = input('sale');
    const response = await call(path, 'POST', token, sale);
    assert.equal(response.status, 201, JSON.stringify(response.error));
    const saleId = response.data.id;
    created.add(saleId);
    const detail = path + '/' + saleId;
    await t.test('managed records, fixed matrix, validated identities and restricted lookup', async () => {
      assert.equal(response.data.staffProfile.branchId, code);
      assert.equal(response.data.userAccount.status, 'ACTIVE');
      assert.ok(response.data.effectivePermissions.includes('sales.leads.view'));
      assert.equal(JSON.stringify(response.data).includes(pwd), false);
      assert.equal((await call(path, 'POST', token, sale)).status, 409);
      const bad = input('invalid');
      bad.profile.profileType = 'TEACHER';
      assert.equal((await call(path, 'POST', token, bad)).status, 400);
      const roles = await call('/staff/roles', 'GET', token);
      assert.equal(roles.status, 200);
      assert.equal(roles.data.find((r: { role: string }) => r.role === 'SALES').defaultLandingRoute, '/sales/dashboard');
      assert.ok((await call(path, 'GET', token)).data.some((r: { id: string }) => r.id === saleId));
      const saleToken = (await login(sale.account.username, pwd)).data.accessToken;
      assert.equal((await call(path, 'GET', saleToken)).status, 403);
      assert.equal((await call(path + '/audit-logs', 'GET', saleToken)).status, 403);
      const options = await call(path + '/lookup/sales', 'GET', saleToken);
      assert.equal(options.status, 200);
      assert.deepEqual(options.data, [{ id: saleId, fullName: sale.profile.fullName, employeeCode: sale.profile.employeeCode.toUpperCase(), branchName: 'Test' }]);
      assert.equal((await call(path + '/lookup/teachers', 'GET', saleToken)).status, 403);
    });
    await t.test('academic teacher picker uses minimal records and ADMIN grants require a separate authority', async () => {
      const denied = input('denied');
      denied.authorization.role = 'ADMIN';
      await assert.rejects(createStaff(createBody.parse(denied), {
        userId: adminId, departmentId: '', scope: { type: 'ALL', scopeIds: [] },
      }), { statusCode: 403 });
      const teacher = input('teacher');
      teacher.profile.profileType = 'TEACHER';
      teacher.profile.departmentId = 'dept-teaching';
      teacher.authorization.role = 'TEACHER';
      const result = await call(path, 'POST', token, teacher);
      assert.equal(result.status, 201);
      created.add(result.data.id);
      assert.equal(result.data.teacherProfile.teacherCode, teacher.profile.employeeCode.toUpperCase());
      const academic = input('academic');
      academic.authorization.role = 'ACADEMIC';
      academic.authorization.scopeType = 'BRANCH';
      academic.profile.branchId = branchId;
      academic.authorization.scopeIds = [branchId];
      const saved = await call(path, 'POST', token, academic);
      assert.equal(saved.status, 201);
      created.add(saved.data.id);
      const teacherToken = (await login(academic.account.username, pwd)).data.accessToken;
      assert.equal((await call(path, 'GET', teacherToken)).status, 403);
      const options = await call(path + '/lookup/teachers', 'GET', teacherToken);
      assert.deepEqual(options.data, [{
        id: result.data.id, fullName: teacher.profile.fullName,
        employeeCode: teacher.profile.employeeCode.toUpperCase(), branchName: 'Test'
      }]);
    });
    await t.test('profile, lock, unlock and temporary-password reset use actor identity and revoke sessions', async () => {
      const saleToken = (await login(sale.account.username, pwd)).data.accessToken;
      const profile = { ...sale.profile, fullName: 'Đã sửa', status: 'ACTIVE' };
      assert.equal((await call(detail, 'PATCH', token, { userId: adminId, profile })).status, 400);
      assert.equal((await call(detail, 'PATCH', token, { userId: saleId, profile })).data.staffProfile.fullName, 'Đã sửa');
      assert.equal((await call(path + '/' + adminId + '/lock', 'POST', token, { status: 'LOCKED', reason: 'self' })).status, 400);
      const locked = await call(detail + '/lock', 'POST', token, { status: 'LOCKED', reason: 'Test lock' });
      assert.equal(locked.status, 200, JSON.stringify(locked.error));
      assert.equal(locked.data.accountStatus, 'LOCKED');
      assert.equal((await call('/auth/me', 'GET', saleToken)).status, 401);
      assert.equal((await call(detail + '/password-reset', 'POST', token, { userId: saleId, mode: 'REQUIRE_RESET_ONLY', reason: 'No unlock' })).status, 400);
      assert.equal((await call(detail + '/unlock', 'POST', token, { status: 'ACTIVE', reason: 'Test unlock' })).status, 200);
      assert.equal((await call('/auth/me', 'GET', saleToken)).status, 401);
      const secret = 'Temporary#234';
      assert.equal((await call(detail + '/password-reset', 'POST', token, { userId: saleId, mode: 'ISSUE_TEMP_PASSWORD', temporaryPassword: secret, reason: 'Reset' })).status, 200);
      assert.equal((await login(sale.account.username, pwd)).status, 401);
      assert.equal((await login(sale.account.username, secret)).data.outcome, 'PASSWORD_RESET_REQUIRED');
      const logs = (await call(path + '/audit-logs', 'GET', token)).data.filter((l: { targetUserId: string }) => l.targetUserId === saleId);
      assert.deepEqual(logs.map((l: { actionType: string }) => l.actionType), ['PASSWORD_RESET_REQUESTED', 'ACCOUNT_UNLOCKED', 'ACCOUNT_LOCKED', 'PROFILE_UPDATED', 'ACCOUNT_CREATED']);
      assert.ok(logs.every((l: { actorUserId: string }) => l.actorUserId === adminId));
      assert.ok(!JSON.stringify(logs).includes(secret));
    });
    await t.test('SMTP rejection rolls back the bundle; resend supersedes the old invitation and activation is one-time', async () => {
      const invitation = input('invite', true);
      rejectMail = true;
      assert.equal((await call(path, 'POST', token, invitation)).status, 500);
      rejectMail = false;
      assert.equal((await pool.query('SELECT id FROM user_accounts WHERE username=$1', [invitation.account.username])).rowCount, 0);
      const result = await call(path, 'POST', token, invitation);
      assert.equal(result.status, 201, JSON.stringify(result.error));
      created.add(result.data.id);
      assert.equal(result.data.accountStatus, 'PENDING_ACTIVATION');
      const first = mailToken();
      assert.equal((await call(path + '/' + result.data.id + '/activate', 'POST', token)).status, 200);
      const second = mailToken();
      assert.notEqual(first, second);
      const reset = (value: string) => call('/auth/reset-password', 'POST', undefined, { token: value, newPassword: pwd, confirmPassword: pwd });
      assert.equal((await reset(first)).status, 400);
      assert.equal((await reset(second)).status, 200);
      assert.equal((await reset(second)).status, 400);
      assert.equal((await login(invitation.account.username, pwd)).data.outcome, 'AUTHENTICATED');
      assert.equal((await call(path + '/' + result.data.id + '/activate', 'POST', token)).status, 409);
    });
    await t.test('student recovery returns the same response for unknown email and delivers a usable link', async () => {
      const username = 'hv.' + suffix;
      const email = username + '@example.test';
      const registered = await call('/auth/register', 'POST', undefined, { username, email, password: pwd, fullName: 'Học viên', phone: '09' + seedPhone + '99' });
      assert.equal(registered.status, 201); created.add(registered.data.user.id);
      const count = emails.length;
      const missing = await call('/auth/forgot-password', 'POST', undefined, { email: 'missing.' + email });
      assert.equal(emails.length, count);
      const known = await call('/auth/forgot-password', 'POST', undefined, { email });
      assert.deepEqual(known, missing);
      assert.equal(emails.length, count + 1);
      assert.equal((await call('/auth/reset-password', 'POST', undefined, { token: mailToken(), newPassword: 'Changed123', confirmPassword: 'Changed123' })).status, 200);
    });
    await t.test('scoped admin cannot delegate ALL, add an unauthorized branch or manage another branch', async () => {
      const scoped = input('scoped');
      scoped.authorization = { role: 'ADMIN', scopeType: 'BRANCH', scopeIds: [code] };
      const result = await call(path, 'POST', token, scoped);
      assert.equal(result.status, 201); created.add(result.data.id);
      const restricted = (await login(scoped.account.username, pwd)).data.accessToken;
      const otherCode = 'other-' + code;
      await pool.query(`INSERT INTO branches(code,name,short_label,address,district,city,phone)
        VALUES($1,'Other','Other','HN','','','0900000000')`, [otherCode]);
      const outsider = input('outside');
      outsider.profile.branchId = otherCode;
      const outside = await call(path, 'POST', token, outsider);
      assert.equal(outside.status, 201);
      created.add(outside.data.id);
      assert.ok(!(await call(path, 'GET', restricted)).data.some((r: { id: string }) => r.id === outside.data.id));
      assert.equal((await call(path + '/' + outside.data.id + '/lock', 'POST', restricted, { status: 'LOCKED', reason: 'Other branch' })).status, 404);
      const otherScope = input('outscope');
      otherScope.authorization = { role: 'SALES', scopeType: 'BRANCH', scopeIds: [otherCode] };
      assert.equal((await call(path, 'POST', restricted, otherScope)).status, 403);
      const transferred = { ...sale.profile, status: 'ACTIVE', branchId: otherCode };
      assert.equal((await call(detail, 'PATCH', restricted, { userId: saleId, profile: transferred })).status, 403);
      const tooBroad = input('broad');
      tooBroad.authorization.scopeType = 'ALL';
      assert.equal((await call(path, 'POST', restricted, tooBroad)).status, 403);
      assert.equal((await call(path + '/' + adminId + '/password-reset', 'POST', restricted, { userId: adminId, mode: 'REQUIRE_RESET_ONLY', reason: 'Test' })).status, 403);
      assert.equal((await call(detail + '/lock', 'POST', restricted, { status: 'LOCKED', reason: 'Within scope' })).status, 200);
    });
  } finally {
    rejectMail = false;
    await inTransaction(async db => {
      const ids = [...created];
      await db.query('DELETE FROM account_audit_logs WHERE target_user_id=ANY($1) OR actor_user_id=ANY($1)', [ids]);
      for (const table of ['auth_sessions', 'user_role_assignments', 'employee_profiles', 'student_profiles']) {
        await db.query(`DELETE FROM ${table} WHERE user_id=ANY($1)`, [ids]);
      }
      await db.query('DELETE FROM user_accounts WHERE id=ANY($1)', [ids]);
      await db.query('DELETE FROM branches WHERE code=ANY($1::text[])', [[code, 'other-' + code]]);
    });
    await Promise.all([new Promise(resolve => http.close(resolve)), new Promise(resolve => smtp.close(resolve))]);
    await pool.end();
  }
});
