export const ACCOUNT_TYPES = ['STUDENT', 'STAFF'] as const
export type AccountType = (typeof ACCOUNT_TYPES)[number]

export const PORTAL_TYPES = ['CLIENT', 'STAFF'] as const
export type PortalType = (typeof PORTAL_TYPES)[number]

export const STUDENT_ROLES = ['STUDENT'] as const
export type StudentRole = (typeof STUDENT_ROLES)[number]

export const STAFF_ROLES = [
  'ADMIN',
] as const

export type StaffRole = (typeof STAFF_ROLES)[number]

export type AccountRole = StudentRole | StaffRole

export const PERMISSION_CODES = [
  // Admin & Governance
  'dashboard.view',
  'courses.view',
  'courses.create',
  'courses.update',
  'courses.publish',
  'tuition.view',
  'tuition.create',
  'tuition.update',
  'training.view',
  'training.manage',
  'consultations.view',
  'student_accounts.view',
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
  'reports.view',

] as const

export type PermissionCode = (typeof PERMISSION_CODES)[number]
