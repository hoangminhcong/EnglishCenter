import path from 'node:path';
import { pool, requireDatabaseUrl } from '../../config/db.js';
import { hashPassword } from '../../shared/utils/crypto.js';
import { seedRolePermissions } from './role-permissions.ts';

export async function runSeed(): Promise<void> {
  requireDatabaseUrl();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Seed application roles
    const roles = [
      ['ADMIN', 'Quản trị hệ thống', 'STAFF'],
      ['STUDENT', 'Học viên', 'CLIENT'],
    ] as const;

    const roleIdMap = new Map<string, string>();
    for (const [code, name, portalType] of roles) {
      const res = await client.query<{ id: string }>(
        `INSERT INTO roles (code, name, portal_type, is_system, is_active)
         VALUES ($1, $2, $3, true, true)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, is_active = true
         RETURNING id`,
        [code, name, portalType],
      );
      if (res.rows[0]) {
        roleIdMap.set(code, res.rows[0].id);
      }
    }

    await seedRolePermissions(client);

    await client.query(
      `INSERT INTO branches (code, name, short_label, address, district, city, phone, study_mode, display_order)
       VALUES ('toeic-online', 'Cơ sở Trực tuyến (TOEIC Online)', 'TOEIC Online', 'Học trực tuyến qua nền tảng số', 'Trực tuyến', 'Toàn quốc', '0981234567', 'ONLINE', 0)
       ON CONFLICT (code) DO UPDATE SET is_active = true
       RETURNING id`,
    );

    const haDongBranchRes = await client.query<{ id: string }>(
      `INSERT INTO branches (code, name, short_label, address, district, city, phone, study_mode, display_order)
       VALUES ('cs-ha-dong', 'Cơ sở 1 – Hà Đông', 'CS1 Hà Đông', 'Số 10 Trần Phú, Hà Đông, Hà Nội', 'Hà Đông', 'Hà Nội', '0981234568', 'OFFLINE', 1)
       ON CONFLICT (code) DO UPDATE SET is_active = true
       RETURNING id`,
    );

    const deptRes = await client.query<{ id: string }>(
      `INSERT INTO departments (code, name, description)
       VALUES ('dept-board', 'Ban Giám đốc & Quản trị', 'Quản trị vận hành trung tâm')
       ON CONFLICT (code) DO UPDATE SET is_active = true
       RETURNING id`,
    );

    const haDongBranchId = haDongBranchRes.rows[0]?.id;
    const boardDeptId = deptRes.rows[0]?.id;
    const adminRoleId = roleIdMap.get('ADMIN');

    if (!haDongBranchId || !boardDeptId || !adminRoleId) {
      throw new Error('Missing seeded reference IDs');
    }

    const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
    if (!password || password.length < 12) throw new Error('Set ADMIN_BOOTSTRAP_PASSWORD (at least 12 characters).');
    const staffPasswordHash = await hashPassword(password);
    const adminAccRes = await client.query<{ id: string }>(
      `INSERT INTO user_accounts (username, email, password_hash, account_type, status, provisioning_method)
       VALUES ('admin', 'admin@englishcenter.edu.vn', $1, 'STAFF', 'ACTIVE', 'TEMPORARY_PASSWORD')
       ON CONFLICT (username) DO NOTHING
       RETURNING id`,
      [staffPasswordHash],
    );
    const adminUserId = adminAccRes.rows[0]?.id;
    if (adminUserId) {
      await client.query(
        `INSERT INTO employee_profiles (user_id, employee_code, full_name, phone, email, profile_type, branch_id, department_id, job_title, status)
         VALUES ($1, 'NV-ADM-01', 'Nguyễn Hoàng Nam', '0901234501', 'admin@englishcenter.edu.vn', 'EMPLOYEE', $2, $3, 'Quản trị viên hệ thống', 'ACTIVE')
         ON CONFLICT (user_id) DO UPDATE SET full_name = EXCLUDED.full_name`,
        [adminUserId, haDongBranchId, boardDeptId],
      );

      await client.query(
        `INSERT INTO user_role_assignments (user_id, role_id, scope_type)
         VALUES ($1, $2, 'ALL')
         ON CONFLICT (user_id, role_id) DO UPDATE SET is_active = true`,
        [adminUserId, adminRoleId],
      );
    }

    await client.query('COMMIT');
    console.log('[db:seed] Seeded roles, branches and administrator.');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

if (import.meta.filename === path.resolve(process.argv[1] ?? '')) {
  try {
    await runSeed();
  } catch (err) {
    console.error('[db:seed] Failed:', err);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
