import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import test, { after, before } from 'node:test';
import { app } from '../../src/app.js';
import { pool } from '../../src/config/db.js';
import { sessionCookieName } from '../../src/config/env.js';
import { runMigrations } from '../../src/db/migrate.js';
import { generateOpaqueToken, hashPassword, hashToken } from '../../src/shared/utils/crypto.ts';
import { seedRolePermissions } from '../../src/db/seeds/role-permissions.ts';
import { requestStudentPasswordReset } from '../../src/modules/auth/auth.service.ts';

let server: Server;
let baseUrl = '';
let dbReachable = false;

before(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
      }
      resolve();
    });
  });

  if (process.env.DATABASE_URL) {
    await runMigrations();
    dbReachable = true;
  }
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
  await pool.end().catch(() => {});
});

test('POST /api/v1/auth/login and /register reject invalid payloads with 422 VALIDATION_ERROR', async () => {
  const loginRes = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: '   ', password: '' }),
  });

  assert.equal(loginRes.status, 422);
  const loginJson = (await loginRes.json()) as {
    success: boolean;
    error: { code: string; details: Array<{ field: string; message: string }> };
  };
  assert.equal(loginJson.success, false);
  assert.equal(loginJson.error.code, 'VALIDATION_ERROR');
  assert.ok(loginJson.error.details.length >= 1);

  const regRes = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'A',
      username: 'ab',
      email: 'not-an-email',
      phone: '123',
      password: 'weak',
    }),
  });

  assert.equal(regRes.status, 422);
  const regJson = (await regRes.json()) as {
    success: boolean;
    error: { code: string; details: Array<{ field: string; message: string }> };
  };
  assert.equal(regJson.success, false);
  assert.equal(regJson.error.code, 'VALIDATION_ERROR');
  assert.ok(regJson.error.details.length >= 4);
});

test('GET /api/v1/auth/me returns 401 UNAUTHORIZED when missing session token', async () => {
  const res = await fetch(`${baseUrl}/auth/me`);
  assert.equal(res.status, 401);
  const json = (await res.json()) as { success: boolean; error: { code: string } };
  assert.equal(json.success, false);
  assert.equal(json.error.code, 'UNAUTHORIZED');
});

test('Student Auth E2E flow: register -> duplicate conflict -> login -> me -> portal redirect -> lock -> logout', async (t) => {
  if (!dbReachable) {
    t.skip('PostgreSQL test database is not reachable in isolated network environment');
    return;
  }

  const suffix = randomUUID().slice(0, 8);
  const username = `hv.test.${suffix}`;
  const email = `hv.test.${suffix}@englishcenter.edu.vn`;
  const password = 'TestStudent123';
  const staffUsername = `stf.test.${suffix}`;
  const staffEmail = `stf.test.${suffix}@englishcenter.edu.vn`;
  let createdUserId: string | null = null;
  let createdStaffId: string | null = null;

  try {
    // 1. Register new student
    const regRes = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Học Viên Kiểm Thử',
        username,
        email,
        phone: '0987654321',
        password,
        confirmPassword: password,
      }),
    });

    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as {
      success: boolean;
      data: {
        success: boolean;
        user: {
          id: string;
          username: string;
          accountType: string;
          portal: string;
          role: string;
        };
      };
    };
    assert.equal(regBody.success, true);
    assert.equal(regBody.data.user.username, username);
    assert.equal(regBody.data.user.accountType, 'STUDENT');
    assert.equal(regBody.data.user.portal, 'CLIENT');
    assert.equal(regBody.data.user.role, 'student');
    createdUserId = regBody.data.user.id;

    // 2. Duplicate username returns 409 CONFLICT
    const dupRes = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Trùng Tài Khoản',
        username,
        email: `other.${suffix}@englishcenter.edu.vn`,
        phone: '0911222333',
        password,
      }),
    });
    assert.equal(dupRes.status, 409);

    // 3. Wrong password returns 401 UNAUTHORIZED
    const wrongLoginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: username, password: 'WrongPassword999' }),
    });
    assert.equal(wrongLoginRes.status, 401);

    // 4. Valid login (using email case-insensitively) issues HttpOnly cookie + session DTO
    const loginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: email.toUpperCase(), password, rememberMe: true }),
    });
    assert.equal(loginRes.status, 200);

    const setCookie = loginRes.headers.get('set-cookie') ?? '';
    assert.match(setCookie, new RegExp(`${sessionCookieName}=`));
    assert.match(setCookie, /HttpOnly/i);
    const cookiePair = setCookie.split(';')[0] ?? '';

    const loginBody = (await loginRes.json()) as {
      success: boolean;
      data: {
        outcome: string;
        accessToken: string;
        session: {
          accountType: string;
          portal: string;
          role: string;
          defaultLandingRoute: string;
          user: { id: string; username: string; displayName: string; phone: string };
        };
      };
    };
    assert.equal(loginBody.data.outcome, 'AUTHENTICATED');
    assert.equal(loginBody.data.session.accountType, 'STUDENT');
    assert.equal(loginBody.data.session.portal, 'CLIENT');
    assert.equal(loginBody.data.session.defaultLandingRoute, '/student/dashboard');
    assert.equal(loginBody.data.session.user.displayName, 'Học Viên Kiểm Thử');

    // 5. GET /auth/me works with HttpOnly cookie and with Bearer token
    const meRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(meRes.status, 200);
    const meBody = (await meRes.json()) as {
      success: boolean;
      data: { user: { id: string; username: string }; accountType: string };
    };
    assert.equal(meBody.data.user.id, createdUserId);
    assert.equal(meBody.data.accountType, 'STUDENT');

    const portalUrl = `${baseUrl}/students/me/portal-overview`;
    const overview = await fetch(portalUrl, { headers: { Cookie: cookiePair } });
    assert.equal(overview.status, 200);
    const { data: portal } = await overview.json();
    assert.equal(portal.student.fullName, 'Học Viên Kiểm Thử');
    assert.equal(portal.hasEnrollment, false);
    assert.equal(portal.classInfo, null);

    const bearerMeRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${loginBody.data.accessToken}` },
    });
    assert.equal(bearerMeRes.status, 200);
    assert.equal((await fetch(`${baseUrl}/staff/cms/branches`, { headers: { Cookie: cookiePair } })).status, 403);
    assert.equal((await fetch(`${baseUrl}/auth/me/profile`, { headers: { Cookie: cookiePair } })).status, 403);
    const wrongPortal = await authRequest('/login', { identifier: username, password }, undefined, 'http://localhost:5174');
    assert.equal((await wrongPortal.json()).data.targetPortal, 'CLIENT');

    // 6. Staff account logging in on Student portal receives PORTAL_REDIRECT_REQUIRED
    const staffHash = await hashPassword(password);
    const staffInsert = await pool.query<{ id: string }>(
      `INSERT INTO user_accounts (username, email, password_hash, account_type, status, provisioning_method)
       VALUES ($1, $2, $3, 'STAFF', 'ACTIVE', 'TEMPORARY_PASSWORD')
       RETURNING id`,
      [staffUsername, staffEmail, staffHash],
    );
    createdStaffId = staffInsert.rows[0]?.id ?? null;

    const staffLoginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: staffUsername, password }),
    });
    assert.equal(staffLoginRes.status, 200);
    const staffLoginBody = (await staffLoginRes.json()) as {
      data: { outcome: string; accountType: string; targetPortal: string };
    };
    assert.equal(staffLoginBody.data.outcome, 'PORTAL_REDIRECT_REQUIRED');
    assert.equal(staffLoginBody.data.targetPortal, 'STAFF');

    // 7. Logout revokes session in DB -> /auth/me returns 401
    const logoutRes = await fetch(`${baseUrl}/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookiePair },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogoutMe = await fetch(`${baseUrl}/auth/me`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(afterLogoutMe.status, 401);
    assert.equal((await fetch(portalUrl, { headers: { Cookie: cookiePair } })).status, 401);

    // 8. Locked student cannot login (403 FORBIDDEN)
    await pool.query("UPDATE user_accounts SET status = 'LOCKED' WHERE id = $1", [createdUserId]);
    const lockedRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: username, password }),
    });
    assert.equal(lockedRes.status, 403);
  } finally {
    if (createdUserId) {
      await pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [createdUserId]);
      await pool.query('DELETE FROM user_role_assignments WHERE user_id = $1', [createdUserId]);
      await pool.query('DELETE FROM student_profiles WHERE user_id = $1', [createdUserId]);
      await pool.query('DELETE FROM user_accounts WHERE id = $1', [createdUserId]);
    }
    if (createdStaffId) {
      await pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [createdStaffId]);
      await pool.query('DELETE FROM user_accounts WHERE id = $1', [createdStaffId]);
    }
  }
});

test('Concurrent registrations share one identity and only eligible students can receive a usable reset token', async t => {
  if (!dbReachable) return t.skip('Set TEST_DATABASE_URL to run PostgreSQL integration tests');
  const suffix = randomUUID().slice(0, 8);
  const username = `hv.reset.${suffix}`;
  const password = 'StudentPass123';
  const register = (name: string, email: string) => authRequest('/register',
    { username: name, email, fullName: 'Học viên Test', phone: '0988888888', password });
  const responses = await Promise.all([register(username, `one.${suffix}@example.test`),
    register(username.toUpperCase(), `two.${suffix}@example.test`)]);
  const users = await pool.query('SELECT id, email FROM user_accounts WHERE lower(username) = $1', [username]);
  try {
    assert.deepEqual(responses.map(response => response.status).sort(), [201, 409]);
    assert.equal(users.rowCount, 1);
    const { id, email } = users.rows[0];
    const denied = () => { throw new Error('Unexpected recovery email'); };
    await requestStudentPasswordReset(`missing.${suffix}@example.test`, denied);
    await pool.query("UPDATE user_accounts SET status='LOCKED' WHERE id=$1", [id]);
    await requestStudentPasswordReset(email, denied);
    await pool.query("UPDATE user_accounts SET status='ACTIVE' WHERE id=$1", [id]);

    let token = '';
    await assert.rejects(requestStudentPasswordReset(email, async (_recipient, raw) => {
      token = raw;
      throw new Error('Delivery failed');
    }), /Delivery failed/);
    const reset = () => authRequest('/reset-password', { token, newPassword: 'StudentReset123', confirmPassword: 'StudentReset123' });
    assert.equal((await reset()).status, 400);
    await requestStudentPasswordReset(email.toUpperCase(), async (recipient, raw) => {
      assert.equal(recipient, email);
      token = raw;
    });
    const stored = await pool.query("SELECT token_hash FROM auth_sessions WHERE user_id=$1 AND revoked_at IS NULL", [id]);
    assert.deepEqual(stored.rows, [{ token_hash: hashToken(token) }]);
    assert.equal((await reset()).status, 200);
    assert.equal((await reset()).status, 400);
    assert.equal((await authRequest('/login', { identifier: username, password })).status, 401);
    assert.equal((await authRequest('/login', { identifier: username, password: 'StudentReset123' })).status, 200);
  } finally {
    for (const { id } of users.rows) {
      await pool.query('DELETE FROM account_audit_logs WHERE target_user_id=$1', [id]);
      for (const table of ['auth_sessions', 'user_role_assignments', 'student_profiles']) {
        await pool.query(`DELETE FROM ${table} WHERE user_id=$1`, [id]);
      }
      await pool.query('DELETE FROM user_accounts WHERE id=$1', [id]);
    }
  }
});

function authRequest(path: string, body?: object, token?: string, origin?: string, method = 'POST') {
  return fetch(`${baseUrl}/auth${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(origin ? { Origin: origin } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

test('Staff HTTP session enforces first login, live grants, own profile and credential revocation', async t => {
  if (!dbReachable) return t.skip('Set TEST_DATABASE_URL to run PostgreSQL integration tests');
  const suffix = randomUUID().slice(0, 8);
  const username = `staff.${suffix}`;
  const email = `${username}@example.test`;
  const temporary = 'Welcome@2026';
  const password = 'First@Password123';
  const updated = 'Second@Password456';
  const staffOrigin = 'http://localhost:5174';
  const branchId = randomUUID();
  const departmentId = randomUUID();
  const userId = randomUUID();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`INSERT INTO branches (id, code, name, short_label, address, district, city, phone)
      VALUES ($1, $2, 'Test', 'Test', 'Test', 'Test', 'Test', '0900000001')`, [branchId, suffix]);
    await client.query(`INSERT INTO departments (id, code, name) VALUES ($1, $2, 'Test')`, [departmentId, suffix]);
    await client.query(`INSERT INTO roles (code,name,portal_type) VALUES ('SALES','Sales','STAFF') ON CONFLICT DO NOTHING`);
    await seedRolePermissions(client);
    await client.query(`INSERT INTO user_accounts (id, username, email, password_hash, account_type, provisioning_method,
      status, must_change_password) VALUES ($1, $2, $3, $4, 'STAFF', 'TEMPORARY_PASSWORD', 'PASSWORD_RESET_REQUIRED', true)`,
      [userId, username, email, await hashPassword(temporary)]);
    await client.query(`INSERT INTO employee_profiles (user_id, employee_code, full_name, phone, email, profile_type,
      branch_id, department_id) VALUES ($1,$2,'Nhân viên Test','0912222222',$3,'EMPLOYEE',$4,$5)`,
      [userId, suffix, email, branchId, departmentId]);
    await client.query(`INSERT INTO user_role_assignments (user_id, role_id, scope_type, scope_ids)
      SELECT $1, id, 'BRANCH', ARRAY[$2::uuid] FROM roles WHERE code='SALES'`, [userId, branchId]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  const login = (secret: string) => authRequest('/login', { identifier: email.toUpperCase(), password: secret }, undefined, staffOrigin);
  try {
    await t.test('challenge requires current credentials, rolls back on rejection and succeeds only once', async () => {
      const response = await login(temporary);
      assert.equal(response.status, 200);
      const { data } = await response.json();
      assert.equal(data.outcome, 'PASSWORD_RESET_REQUIRED');
      assert.equal(data.accessToken, undefined);
      assert.equal((await authRequest('/me', undefined, data.challengeId, undefined, 'GET')).status, 401);
      const finish = (currentPassword: string, newPassword: string) => authRequest('/first-login-password',
        { challengeId: data.challengeId, currentPassword, newPassword, confirmPassword: newPassword });
      assert.equal((await finish(temporary, 'weakpass123')).status, 422);
      assert.equal((await finish('WrongPass!0', password)).status, 400);
      const attempts = await Promise.all([finish(temporary, password), finish(temporary, password)]);
      assert.deepEqual(attempts.map(res => res.status).sort(), [200, 400]);
      const success = attempts.find(res => res.status === 200)!;
      assert.match(success.headers.get('set-cookie') ?? '', /HttpOnly/);
      assert.equal((await success.json()).data.session.user.status, 'ACTIVE');
      assert.equal((await login(temporary)).status, 401);
    });

    const { data } = await (await login(password)).json();
    const token = data.accessToken;
    const get = (path: string, bearer = token) => authRequest(path, undefined, bearer, undefined, 'GET');
    await t.test('staff DTO matches live assignments and profile edits only affect the owner', async () => {
      assert.equal(data.outcome, 'AUTHENTICATED');
      assert.equal(data.session.portal, 'STAFF');
      assert.deepEqual(data.session.roles, ['SALES']);
      assert.equal(data.session.defaultLandingRoute, '/sales/dashboard');
      assert.deepEqual(data.session.scopes['sales.leads.view'], { type: 'BRANCH', scopeIds: [branchId] });
      assert.ok(!data.session.permissions.includes('accounts.grant_admin'));
      const me = await (await get('/me')).json();
      assert.deepEqual(me.data, data.session);
      const profile = (await (await get('/me/profile')).json()).data;
      assert.equal(profile.account.id, userId);
      assert.equal(profile.account.passwordHash, undefined);
      const patch = (body: object) => authRequest('/me/profile', body, token, undefined, 'PATCH');
      assert.equal((await patch({ phone: '0901111111', userId: randomUUID() })).status, 422);
      const saved = await patch({ phone: '0901111111' });
      assert.equal(saved.status, 200);
      assert.equal((await saved.json()).data.session.employee.phone, '0901111111');
      await pool.query("UPDATE user_role_assignments SET scope_type='OWN', scope_ids='{}' WHERE user_id=$1", [userId]);
      assert.equal((await (await get('/me')).json()).data.scopes['sales.leads.view'].type, 'OWN');
    });

    await t.test('changing password keeps the current session, revokes others and records the change', async () => {
      const other = (await (await login(password)).json()).data.accessToken;
      const change = (currentPassword: string) => authRequest('/change-password',
        { currentPassword, newPassword: updated, confirmPassword: updated }, token);
      assert.equal((await change('Incorrect1!')).status, 400);
      assert.equal((await change(password)).status, 200);
      assert.equal((await get('/me', other)).status, 401);
      assert.equal((await get('/me')).status, 200);
      assert.equal((await login(password)).status, 401);
      const { rows } = await pool.query('SELECT action_type FROM account_audit_logs WHERE target_user_id=$1 ORDER BY occurred_at', [userId]);
      assert.deepEqual(rows.map(r => r.action_type), ['FIRST_LOGIN_PASSWORD_CHANGED', 'OWN_PROFILE_UPDATED', 'OWN_PASSWORD_CHANGED']);
    });

    await t.test('reset rejects invalid or expired tokens and revokes every session on success', async () => {
      const raw = generateOpaqueToken();
      const reset = (secret: string) => authRequest('/reset-password', { token: secret, newPassword: password, confirmPassword: password });
      assert.equal((await reset('unknown')).status, 400);
      await pool.query(`INSERT INTO auth_sessions (user_id, token_hash, token_type, expires_at)
        VALUES ($1,$2,'PASSWORD_RESET',now() - interval '1 minute')`, [userId, hashToken(raw)]);
      assert.equal((await reset(raw)).status, 400);
      await pool.query("UPDATE auth_sessions SET expires_at=now() + interval '1 minute' WHERE token_hash=$1", [hashToken(raw)]);
      assert.equal((await reset(raw)).status, 200);
      assert.equal((await reset(raw)).status, 400);
      assert.equal((await get('/me')).status, 401);
      assert.equal((await login(updated)).status, 401);
      const nextLogin = await login(password);
      assert.equal(nextLogin.status, 200);
      const nextToken = (await nextLogin.json()).data.accessToken;
      await pool.query('UPDATE user_role_assignments SET is_active=false WHERE user_id=$1', [userId]);
      assert.equal((await get('/me', nextToken)).status, 403);
      assert.equal((await login(password)).status, 403);
    });
  } finally {
    for (const table of ['auth_sessions', 'user_role_assignments', 'employee_profiles']) {
      await pool.query(`DELETE FROM ${table} WHERE user_id = $1`, [userId]);
    }
    await pool.query('DELETE FROM account_audit_logs WHERE target_user_id = $1', [userId]);
    await pool.query('DELETE FROM user_accounts WHERE id = $1', [userId]);
    await pool.query('DELETE FROM departments WHERE id = $1', [departmentId]);
    await pool.query('DELETE FROM branches WHERE id = $1', [branchId]);
  }
});
