import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { pool, requireDatabaseUrl } from '../config/db.ts';
import { databaseUrl, localPostgresDataDir, nodeEnv } from '../config/env.ts';

const run = promisify(execFile);
const backendDir = path.resolve(import.meta.dirname, '..', '..');

async function probeDatabase(dataDir: string) {
  try {
    const { rows } = await pool.query<{ setting: string | null }>(
      "SELECT setting FROM pg_settings WHERE name = 'data_directory'",
    );
    const activeDir = rows[0]?.setting;
    if (activeDir && path.relative(dataDir, activeDir) !== '') {
      throw new Error(`Cổng database đang dùng thư mục khác: ${activeDir}. Kiểm tra CLIENT_ADMIN_DATABASE_URL.`);
    }
    return 'ready';
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ECONNREFUSED') return 'stopped';
    if (code === '57P03') return 'starting';
    throw error;
  }
}

export async function ensureLocalPostgres() {
  if (!localPostgresDataDir || nodeEnv !== 'development') return;
  requireDatabaseUrl();
  const url = new URL(databaseUrl);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return;
  const dataDir = path.resolve(backendDir, localPostgresDataDir);
  const log = path.join(path.dirname(dataDir), 'postgres.log');
  const state = await probeDatabase(dataDir);
  if (state === 'ready') return;

  let startFailure: unknown;
  if (state === 'stopped') {
    const versionFile = path.join(dataDir, 'PG_VERSION');
    if (!existsSync(versionFile)) throw new Error(`Thiếu thư mục dữ liệu PostgreSQL đã khởi tạo: ${dataDir}`);
    const major = (await readFile(versionFile, 'utf8')).trim();
    const executable = process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl';
    const bundled = path.join(backendDir, '.local-data', 'pgsql', 'bin', executable);
    const pgCtl = existsSync(bundled) ? bundled : executable;
    const { stdout } = await run(pgCtl, ['--version'], { windowsHide: true }).catch(() => {
      throw new Error(`Cần PostgreSQL ${major}. Hãy thêm pg_ctl vào PATH hoặc đặt bộ chương trình ở backend/.local-data/pgsql.`);
    });
    if (stdout.match(/\(PostgreSQL\)\s+(\d+)/)?.[1] !== major) {
      throw new Error(`Thư mục dữ liệu yêu cầu PostgreSQL ${major}. Phiên bản hiện tại là ${stdout.trim()}.`);
    }
    const host = url.hostname === '[::1]' ? '::1' : '127.0.0.1';
    console.info(`[db] Đang khởi động PostgreSQL từ ${dataDir}`);
    try {
      // PostgreSQL outlives pg_ctl. Inherited pipes can stay open after pg_ctl exits on Windows.
      const child = spawn(pgCtl, ['start', '-D', dataDir, '-l', log, '-o', `-h ${host} -p ${url.port || '5432'}`, '-w', '-t', '60'],
        { windowsHide: true, stdio: 'ignore' });
      const [code] = await once(child, 'exit');
      if (code !== 0) throw new Error(`pg_ctl dừng với mã ${code}. Xem ${log}.`);
    } catch (error) {
      // Another launcher may have obtained the cluster lock between our probe and pg_ctl.
      startFailure = error;
    }
  }
  const deadline = Date.now() + (startFailure ? 5_000 : 60_000);
  do {
    if (await probeDatabase(dataDir) === 'ready') return;
    await delay(250);
  } while (Date.now() < deadline);
  throw startFailure ?? new Error(`PostgreSQL chưa sẵn sàng. Xem ${log}.`);
}
