import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const DB_DIR = path.join(import.meta.dirname, '..', '..', 'src', 'db');
const MIGRATIONS_DIR = path.join(DB_DIR, 'migrations');
const SCHEMA_PATH = path.join(DB_DIR, 'schema.sql');

test('schema.sql stays synchronized with all numbered SQL migrations and obeys DB rules', async () => {
  const schemaSql = (await readFile(SCHEMA_PATH, 'utf8')).replace(/\r\n/g, '\n');
  const migrationFiles = (await readdir(MIGRATIONS_DIR))
    .filter((file) => file.endsWith('.sql'))
    .sort();

  assert.deepEqual(migrationFiles.map(file => file.slice(0, 3)),
    migrationFiles.map((_, index) => String(index + 1).padStart(3, '0')));

  const migrations = await Promise.all(migrationFiles.map(file => readFile(path.join(MIGRATIONS_DIR, file), 'utf8')));
  const statements = (sql: string) => sql.split(/\r?\n/)
    .map(line => line.trimEnd())
    .filter(line => line.trim() && !line.trimStart().startsWith('--'))
    .join('\n');
  assert.ok(statements(schemaSql) === statements(migrations.join('\n')),
    'schema.sql must contain exactly the statements from all numbered migrations, in order');

  const tableMatches = [...schemaSql.matchAll(/^CREATE TABLE\s+([a-z0-9_]+)\s*\(/gm)];
  const tableNames = tableMatches.map((m) => m[1]);
  assert.ok(tableNames.includes('consultation_requests'));
  for (const retired of ['leads','receivables','teaching_session_plans','enrollments']) assert.ok(!tableNames.includes(retired));

  assert.equal(
    /\b(FLOAT|DOUBLE\s+PRECISION|REAL)\b/i.test(schemaSql),
    false,
    'Floating-point types are forbidden by DB conventions',
  );

  for (const tableBlock of schemaSql.split(/^CREATE TABLE\s+/gm).slice(1)) {
    const tableDef = tableBlock.split(/\);\r?\n/)[0] ?? '';
    const tableName = tableDef.split(/\s+/)[0] ?? 'unknown';
    assert.match(
      tableDef,
      /id UUID PRIMARY KEY DEFAULT gen_random_uuid\(\)/,
      `Table ${tableName} must use UUID PRIMARY KEY DEFAULT gen_random_uuid()`,
    );
    assert.match(
      tableDef,
      /created_at TIMESTAMPTZ NOT NULL DEFAULT now\(\)/,
      `Table ${tableName} must include created_at TIMESTAMPTZ`,
    );
    assert.match(
      tableDef,
      /updated_at TIMESTAMPTZ NOT NULL DEFAULT now\(\)/,
      `Table ${tableName} must include updated_at TIMESTAMPTZ`,
    );
  }
});
