import path from 'node:path';
import { inTransaction, pool, requireDatabaseUrl, type DbClient } from '../../config/db.ts';

// Fixed staff-web role templates. Only the grants listed for each role are seeded.
const fixedPermissions = {
  ADMIN: [
    'dashboard.view',
    'training.view',
    'reports.view',
    'accounts.view',
    'accounts.create',
    'accounts.update',
    'accounts.lock',
    'accounts.reset_password',
    'accounts.grant_admin',
    'roles.view',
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
  SALES: [
    'sales.dashboard.view',
    'sales.leads.view',
    'sales.leads.create',
    'sales.leads.update',
    'sales.leads.reopen',
    'sales.consultations.view',
    'sales.consultations.create',
    'sales.followups.view',
    'sales.followups.create',
    'sales.followups.update',
    'sales.courses.view',
    'sales.classes.view',
    'sales.registrations.view',
    'sales.registrations.create',
    'sales.registrations.update',
  ],
  ACCOUNTANT: [
    'finance.dashboard.view',
    'finance.receivables.view',
    'finance.receivables.create',
    'finance.payments.view',
    'finance.payments.create',
    'finance.payments.update',
    'finance.transactions.view',
    'finance.receipts.view',
    'finance.receipts.create',
    'finance.refunds.view',
    'finance.refunds.create',
    'finance.refunds.approve',
    'finance.reports.view',
  ],
  ACADEMIC: [
    'academic.dashboard.view',
    'students.view',
    'students.create',
    'students.update',
    'classes.view',
    'classes.create',
    'classes.update',
    'classes.assign_students',
    'classes.transfer_students',
    'class-placement.view',
    'class-placement.assign',
    'student-status.view',
    'student-status.manage',
    'course-content.view',
    'course-content.update',
    'sales.registrations.review',
  ],
  TEACHER: [
    'teacher.dashboard.view',
    'teacher.classes.view',
    'teacher.schedule.view',
    'teacher.schedule.request',
    'teaching-plan.view',
    'teaching-plan.update',
    'attendance.view',
    'attendance.create',
    'attendance.update',
    'assignments.view',
    'assignments.create',
    'assignments.update',
    'assignments.close',
    'assignments.grade',
    'grades.view',
    'grades.create',
    'grades.update',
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
