import { pool } from '../../src/config/db.ts';

// Each suite has a private schema. Exercise an Admin whose grant has been revoked.
export async function withoutPermission<T>(code: string, request: () => Promise<T>) {
  const { rows } = await pool.query(`DELETE FROM role_permissions rp USING roles r, permissions p
    WHERE rp.role_id=r.id AND rp.permission_id=p.id AND r.code='ADMIN' AND p.code=$1
    RETURNING rp.role_id, rp.permission_id`, [code]);
  try {
    return await request();
  } finally {
    for (const row of rows) await pool.query('INSERT INTO role_permissions(role_id,permission_id) VALUES ($1,$2)', [row.role_id,row.permission_id]);
  }
}
