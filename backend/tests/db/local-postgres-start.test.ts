import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import pg from 'pg';

const run = promisify(execFile);
const backend = path.resolve(import.meta.dirname, '..', '..');
const bin = path.join(backend, '.local-data', 'pgsql', 'bin');
const suffix = process.platform === 'win32' ? '.exe' : '';
const initdb = path.join(bin, 'initdb' + suffix);
const pgCtl = path.join(bin, 'pg_ctl' + suffix);

test('local startup reuses a running cluster and restores the same data after shutdown', {
  skip: !existsSync(initdb) || process.getuid?.() === 0,
}, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'english-center-pg-test-'));
  const data = path.join(dir, 'postgres');
  const password = randomUUID();
  const pwfile = path.join(dir, 'pwfile');
  const reservation = createServer();
  await new Promise<void>(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const address = reservation.address();
  assert.ok(address && typeof address === 'object');
  await new Promise<void>(resolve => reservation.close(() => resolve()));
  const connectionString = `postgresql://tester:${password}@127.0.0.1:${address.port}/postgres`;
  const env = { ...process.env, NODE_ENV: 'development', CLIENT_ADMIN_DATABASE_URL: connectionString, LOCAL_POSTGRES_DATA_DIR: data };
  const boot = () => run(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval',
    "import {ensureLocalPostgres} from './src/db/start-local-postgres.ts'; import {pool} from './src/config/db.ts'; try {await ensureLocalPostgres()} finally {await pool.end()}",
  ], { cwd: backend, env, windowsHide: true, timeout: 90_000 });
  const stop = () => run(pgCtl, ['stop', '-D', data, '-m', 'fast', '-w'], { windowsHide: true });
  async function query(sql: string) {
    const client = new pg.Client({ connectionString });
    await client.connect();
    try { return await client.query(sql); } finally { await client.end(); }
  }

  try {
    await writeFile(pwfile, password, { mode: 0o600 });
    await run(initdb, ['-D', data, '-U', 'tester', '-A', 'scram-sha-256', '--pwfile', pwfile, '--no-sync', '--no-locale'], { windowsHide: true });
    await boot();
    const started = "SELECT pg_postmaster_start_time()::text AS time";
    const first = await query(started);
    await query('CREATE TABLE saved_course AS SELECT 1 AS id');
    await boot();
    assert.deepEqual((await query(started)).rows, first.rows);
    await stop();
    await boot();
    assert.deepEqual((await query('SELECT id FROM saved_course')).rows, [{ id: 1 }]);
  } finally {
    if (existsSync(path.join(data, 'postmaster.pid'))) await stop();
    await rm(dir, { recursive: true, force: true });
  }
});
