import path from 'node:path';
import { inTransaction, pool, requireDatabaseUrl, type DbClient } from '../../config/db.ts';

// Fixed staff-web role templates. Only the grants listed for each role are seeded.
const fixedPermissions = {
  ADMIN: [
    'dashboard.view',
    'training.view',
    'training.manage',
    'consultations.view',
    'student_accounts.view',
    'reports.view',
    'courses.view',
    'courses.create',
    'courses.update',
    'courses.publish',
    'tuition.view',
    'tuition.create',
    'tuition.update',
    'center_info.view',
    'center_info.update',
    'branches.view',
    'branches.create',
    'branches.update',
    'news.view',
    'news.create',
    'news.update',
    'news.publish',
    'jobs.view',
    'jobs.create',
    'jobs.update',
    'jobs.publish',
    'achievements.view',
    'achievements.create',
    'achievements.update',
    'achievements.publish',
    'materials.view',
    'materials.create',
    'materials.update',
    'materials.publish',
    'study_zone.view',
    'study_zone.create',
    'study_zone.update',
    'study_zone.publish',
    'tests.view',
    'tests.create',
    'tests.update',
    'tests.publish',
    'toeic_config.view',
    'toeic_config.create',
    'toeic_config.update',
    'toeic_config.activate',
  ],
} as const;

export async function seedRolePermissions(db: DbClient): Promise<void> {
  for (const [role, codes] of Object.entries(fixedPermissions)) {
    await db.query(
      `INSERT INTO permissions (code, module)
       SELECT code, split_part(code, '.', 1) FROM unnest($1::text[]) AS p(code)
       ON CONFLICT (code) DO NOTHING`,
      [codes],
    );
    await db.query(
      `INSERT INTO role_permissions (role_id, permission_id)
       SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
       WHERE r.code = $1 AND p.code = ANY($2::text[])
       ON CONFLICT (role_id, permission_id) DO NOTHING`,
      [role, codes],
    );
  }
}

if (import.meta.filename === path.resolve(process.argv[1] ?? '')) {
  try {
    requireDatabaseUrl();
    await inTransaction(seedRolePermissions);
  } finally {
    await pool.end();
  }
}
