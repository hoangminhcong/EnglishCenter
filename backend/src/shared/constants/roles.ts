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
  'STUDENT',
] as const;
export type RoleCode = (typeof ROLES)[number];

export const STAFF_ROLE_DEFAULTS = {
  ADMIN: { shortBadge: 'Admin', scopeType: 'ALL', scope: 'all', defaultLandingRoute: '/dashboard', description: 'Quản trị hệ thống và danh mục trung tâm.' },
} as const;
