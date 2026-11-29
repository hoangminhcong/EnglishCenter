export const ACCOUNT_TYPES = ['STUDENT', 'STAFF'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const PORTAL_TYPES = ['CLIENT', 'STAFF'] as const;
export type PortalType = (typeof PORTAL_TYPES)[number];

export const ACCOUNT_STATUSES = [
  'PENDING_ACTIVATION',
  'ACTIVE',
  'LOCKED',
  'DISABLED',
  'PASSWORD_RESET_REQUIRED',
] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const ROLES = [
  'ADMIN',
  'SALES',
  'ACCOUNTANT',
  'ACADEMIC',
  'TEACHER',
  'STUDENT',
] as const;
export type RoleCode = (typeof ROLES)[number];

export const STAFF_ROLE_DEFAULTS = {
  ADMIN: { shortBadge: 'Admin', scopeType: 'ALL', scope: 'all', defaultLandingRoute: '/dashboard', description: 'Quản trị hệ thống và danh mục trung tâm.' },
  SALES: { shortBadge: 'Sale', scopeType: 'OWN', scope: 'own', defaultLandingRoute: '/sales/dashboard', description: 'Tư vấn tuyển sinh và quản lý hồ sơ đăng ký.' },
  ACCOUNTANT: { shortBadge: 'Kế toán', scopeType: 'ALL', scope: 'all', defaultLandingRoute: '/accounting/dashboard', description: 'Theo dõi học phí, công nợ và thanh toán.' },
  ACADEMIC: { shortBadge: 'Giáo vụ', scopeType: 'ALL', scope: 'all', defaultLandingRoute: '/academic/dashboard', description: 'Quản lý học viên, lớp học và yêu cầu học vụ.' },
  TEACHER: { shortBadge: 'Giảng viên', scopeType: 'OWN', scope: 'assigned_classes_only', defaultLandingRoute: '/teacher/dashboard', description: 'Giảng dạy và đánh giá lớp được phân công.' },
} as const;
