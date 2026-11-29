import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import test, { after, before } from 'node:test';
import { app } from '../../src/app.ts';
import { inTransaction, pool } from '../../src/config/db.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { seedRolePermissions } from '../../src/db/seeds/role-permissions.ts';
import { hashPassword } from '../../src/shared/utils/crypto.ts';

let server: Server;
let base: string;
const cms = '/staff/cms/branches';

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

function request(path: string, method = 'GET', token?: string, body?: object) {
  return fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:5174',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

test('Branch routes enforce authentication and validate public filters', async () => {
  for (const [method, path] of [['GET', cms], ['POST', cms], ['PUT', cms + '/abc']] as const) {
    assert.equal((await request(path, method)).status, 401);
  }
  const invalid = await request('/public/branches?scope=private');
  assert.equal(invalid.status, 422);
  assert.equal((await invalid.json()).error.details[0].field, 'scope');
});

test('Branches API shares data between public and staff while enforcing each permission and scope', {
  skip: !process.env.TEST_DATABASE_URL && 'Set TEST_DATABASE_URL to run PostgreSQL integration tests',
}, async t => {
  const suffix = randomUUID().slice(0, 8);
  const homeId = randomUUID();
  const departmentId = randomUUID();
  const userId = randomUUID();
  const username = 'br.' + suffix;
  const homeCode = 'home-' + suffix;
  const code = 'new-' + suffix;
  const password = 'BranchTest#123';
  const passwordHash = await hashPassword(password);
  const grantId = randomUUID();
  await inTransaction(async db => {
    await db.query(`INSERT INTO branches (id,code,name,short_label,address,district,city,phone,display_order)
      VALUES ($1,$2,'Home','Home','HN','','','0900000000',1)`, [homeId, homeCode]);
    await db.query("INSERT INTO departments (id,code,name) VALUES ($1,$2,'Test')", [departmentId, suffix]);
    await db.query(`INSERT INTO roles (code,name,portal_type) VALUES ('ADMIN','Admin','STAFF'),('SALES','Sales','STAFF')
      ON CONFLICT (code) DO NOTHING`);
    await seedRolePermissions(db);
    await db.query(`INSERT INTO user_accounts (id, username, email, password_hash, account_type, provisioning_method)
      VALUES ($1,$2,$3,$4,'STAFF','TEMPORARY_PASSWORD')`, [userId, username, username + '@example.test', passwordHash]);
    await db.query(`INSERT INTO employee_profiles (user_id,employee_code,full_name,phone,email,profile_type,branch_id,department_id)
      VALUES ($1,$2,'Tester','0900000000',$3,'EMPLOYEE',$4,$5)`, [userId, suffix, username + '@example.test', homeId, departmentId]);
    await db.query(`INSERT INTO user_role_assignments (id,user_id,role_id,scope_type)
      SELECT $1,$2,id,'ALL' FROM roles WHERE code='ADMIN'`, [grantId, userId]);
  });

  const input = {
    id: code, name: 'Cơ sở kiểm thử', shortLabel: 'Test', address: 'Hà Nội', city: 'Hà Nội', district: '',
    phone: '0900000000', email: 'branch@example.test', workingHours: '08:00–18:00', lat: 21.012345,
    lng: 105.815, studyMode: 'Online', mapUrl: '', isActive: true, showOnMap: false, showInSchedule: true,
    displayOrder: 5,
  };
  const publicList = async (scope?: string) => {
    const res = await request('/public/branches' + (scope ? '?scope=' + scope : ''));
    assert.equal(res.status, 200);
    return (await res.json()).data as { id: string; displayOrder: number }[];
  };

  try {
    const login = await request('/auth/login', 'POST', undefined, { identifier: username, password });
    assert.equal(login.status, 200);
    const { accessToken: token } = (await login.json()).data;

    await t.test('CMS creates once, validates updates and serves the documented public projections', async () => {
      const created = await request(cms, 'POST', token, input);
      assert.equal(created.status, 201);
      assert.deepEqual((await created.json()).data, input);
      assert.equal((await request(cms, 'POST', token, input)).status, 409);
      assert.equal((await request(cms + '/' + code, 'PUT', token, { ...input, id: homeCode })).status, 400);
      const absent = 'absent-' + suffix;
      assert.equal((await request(cms + '/' + absent, 'PUT', token, { ...input, id: absent })).status, 404);
      assert.equal((await request(cms, 'POST', token, { ...input, lat: 92 })).status, 422);
      const visible = await publicList();
      const branch = visible.find(row => row.id === code)!;
      assert.ok(branch);
      assert.ok(!('email' in branch) && !('workingHours' in branch));
      assert.deepEqual(visible.map(row => row.displayOrder), visible.map(row => row.displayOrder).sort((a,b) => a-b));
      assert.ok(!(await publicList('map')).some(row => row.id === code));
      assert.ok((await publicList('schedule')).some(row => row.id === code));
      const hidden = await request(cms + '/' + code, 'PUT', token, { ...input, displayOrder: undefined, isActive: false });
      assert.equal(hidden.status, 200);
      assert.equal((await hidden.json()).data.displayOrder, 5);
      assert.ok(!(await publicList()).some(row => row.id === code));
      const list = await request(cms, 'GET', token);
      assert.ok((await list.json()).data.some((row: typeof input) => row.id === code && !row.isActive));
      await pool.query('UPDATE branches SET is_active=true, deleted_at=now() WHERE code=$1', [code]);
      assert.ok(!(await publicList()).some(row => row.id === code));
      const afterDeletion = await request(cms, 'GET', token);
      assert.ok(!(await afterDeletion.json()).data.some((row: typeof input) => row.id === code));
      assert.equal((await request(cms + '/' + code, 'PUT', token, input)).status, 404);
      await pool.query('UPDATE branches SET is_active=false, deleted_at=NULL WHERE code=$1', [code]);
    });

    await t.test('BRANCH scope uses granted UUIDs, denies new branches and cannot update another branch by code', async () => {
      await pool.query("UPDATE user_role_assignments SET scope_type='BRANCH', scope_ids=ARRAY[$2::uuid] WHERE id=$1",
        [grantId, homeId]);
      const list = await request(cms, 'GET', token);
      const rows = (await list.json()).data;
      assert.deepEqual(rows.map((row: typeof input) => row.id), [homeCode]);
      assert.equal((await request(cms + '/' + homeCode, 'PUT', token, { ...rows[0], name: 'Updated home' })).status, 200);
      assert.equal((await request(cms + '/' + code, 'PUT', token, input)).status, 403);
      assert.equal((await request(cms, 'POST', token, { ...input, id: 'denied-' + suffix })).status, 403);
      assert.ok(!(await publicList()).some(row => row.id === code));
      await pool.query("UPDATE user_role_assignments SET scope_ids='{}' WHERE id=$1", [grantId]);
      assert.deepEqual((await (await request(cms, 'GET', token)).json()).data, []);
    });

    await t.test('role changes take effect on the existing token and staff cannot supply their own scope', async () => {
      await pool.query("UPDATE user_role_assignments SET scope_type='OWN' WHERE id=$1", [grantId]);
      assert.equal((await request(cms, 'GET', token)).status, 403);
      await pool.query(`UPDATE user_role_assignments SET role_id=(SELECT id FROM roles WHERE code='SALES'),
        scope_type='ALL' WHERE id=$1`, [grantId]);
      assert.equal((await request(cms + '?scope=ALL', 'GET', token)).status, 403);
      assert.equal((await request(cms, 'POST', token, { ...input, permissions: ['branches.create'] })).status, 403);
      assert.equal((await request(cms + '/' + code, 'PUT', token, input)).status, 403);
    });
  } finally {
    await inTransaction(async db => {
      await db.query('DELETE FROM auth_sessions WHERE user_id=$1', [userId]);
      await db.query('DELETE FROM user_role_assignments WHERE user_id=$1', [userId]);
      await db.query('DELETE FROM employee_profiles WHERE user_id=$1', [userId]);
      await db.query('DELETE FROM user_accounts WHERE id=$1', [userId]);
      await db.query('DELETE FROM departments WHERE id=$1', [departmentId]);
      await db.query('DELETE FROM branches WHERE code = ANY($1::text[])', [[code, homeCode, 'denied-' + suffix]]);
    });
  }
});
