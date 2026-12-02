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

test('reporting aggregates persisted data by Vietnam month and granted scope', { skip: !enabled && 'Set TEST_DATABASE_URL' }, async () => {
  const north = randomUUID(), south = randomUUID(), course = randomUUID();
  await pool.query(`INSERT INTO branches(id,code,name,short_label,address,district,city,phone)
    VALUES($1,'north','North','N','','','',''),($2,'south','South','S','','','','')`, [north, south]);
  await pool.query(`INSERT INTO course_catalogs(id,code,slug,name,target_score_label,status)
    VALUES($1,'R17','reports17','TOEIC 17','650','ACTIVE')`, [course]);
  await pool.query(`INSERT INTO roles(code,name,portal_type) VALUES('ADMIN','Admin','STAFF')`);
  await seedRolePermissions(pool);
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
  const admin = await staff('global17','ADMIN',south,'ALL','dept-board');
  const scoped = await staff('scoped17','ADMIN',north,'BRANCH','dept-board');
  await pool.query("INSERT INTO consultation_requests(details) VALUES ('{}')");
  const overview = await api(dashboard+'?period=3m',200,admin.token);
  assert.equal(overview.activity.length,3);
  assert.equal(overview.activity.at(-1).inquiries,1);
  assert.equal(overview.kpis.find((x: {id:string}) => x.id==='courses').value,'1');
  const report = await api(summary+'?period=6m&branchId=ALL',200,admin.token);
  assert.deepEqual(report.topTestsTable,[]);
  await api(summary+'?period=3m&branchId=ALL',403,scoped.token);
});
