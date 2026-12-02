import {
  type AccessScopeType,
  type AuthenticatedStaffSessionDto,
  type PermissionCode,
  type PermissionScopeGrant,
  type StaffRole,
  type StaffUser,
} from '@/types/rbac.types'

export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  ADMIN: 'Quản trị hệ thống (Admin)',
}

export const ACCESS_SCOPE_LABELS: Record<AccessScopeType, string> = {
  OWN: 'OWN – Chỉ dữ liệu do chính nhân sự phụ trách / lớp được phân công',
  TEAM: 'TEAM – Dữ liệu thuộc phòng ban / nhóm quản lý',
  BRANCH: 'BRANCH – Dữ liệu thuộc cơ sở được phân quyền',
  ALL: 'ALL – Toàn trung tâm (Tất cả cơ sở)',
}

type PermissionModuleGroup =
  | 'Dashboard'
  | 'Courses & Tuition'
  | 'Content CMS'
  | 'Learning Content'
  | 'TOEIC Configuration'
  | 'Reports'

export interface PermissionMetaItem {
  code: PermissionCode
  group: PermissionModuleGroup
  label: string
}

export const PERMISSION_CATALOG: readonly PermissionMetaItem[] = [
  // 1. Dashboard
  { code: 'dashboard.view', group: 'Dashboard', label: 'Xem Admin Dashboard tổng quan' },
  { code: 'training.view', group: 'Dashboard', label: 'Xem giám sát tổng quan lớp đào tạo & lịch khai giảng' },
  { code: 'training.manage', group: 'Dashboard', label: 'Tạo và cập nhật lịch khai giảng' },
  { code: 'student_accounts.view', group: 'Dashboard', label: 'Xem tài khoản học viên' },
  { code: 'consultations.view', group: 'Dashboard', label: 'Xem thông tin đăng ký tư vấn' },

  // 3. Courses & Tuition Policy
  { code: 'courses.view', group: 'Courses & Tuition', label: 'Xem danh mục khóa học' },
  { code: 'courses.create', group: 'Courses & Tuition', label: 'Tạo khóa học mới' },
  { code: 'courses.update', group: 'Courses & Tuition', label: 'Chỉnh sửa thông tin khóa học' },
  { code: 'courses.publish', group: 'Courses & Tuition', label: 'Xuất bản / Tạm dừng khóa học trên Website' },
  { code: 'tuition.view', group: 'Courses & Tuition', label: 'Xem chính sách học phí & ưu đãi' },
  { code: 'tuition.create', group: 'Courses & Tuition', label: 'Tạo chính sách học phí mới' },
  { code: 'tuition.update', group: 'Courses & Tuition', label: 'Cập nhật / Lưu trữ chính sách học phí' },

  // 8. Content CMS
  { code: 'center_info.view', group: 'Content CMS', label: 'Xem thông tin trung tâm' },
  { code: 'center_info.update', group: 'Content CMS', label: 'Cập nhật thông tin trung tâm' },
  { code: 'branches.view', group: 'Content CMS', label: 'Xem hệ thống cơ sở' },
  { code: 'branches.create', group: 'Content CMS', label: 'Tạo cơ sở mới' },
  { code: 'branches.update', group: 'Content CMS', label: 'Cập nhật thông tin cơ sở' },
  { code: 'news.view', group: 'Content CMS', label: 'Xem tin tức & thông báo' },
  { code: 'news.create', group: 'Content CMS', label: 'Soạn tin tức mới' },
  { code: 'news.update', group: 'Content CMS', label: 'Chỉnh sửa tin tức' },
  { code: 'news.publish', group: 'Content CMS', label: 'Xuất bản / Ẩn tin tức' },
  { code: 'jobs.view', group: 'Content CMS', label: 'Xem tin tuyển dụng' },
  { code: 'jobs.create', group: 'Content CMS', label: 'Tạo tin tuyển dụng' },
  { code: 'jobs.update', group: 'Content CMS', label: 'Cập nhật tin tuyển dụng' },
  { code: 'jobs.publish', group: 'Content CMS', label: 'Xuất bản / Đóng tin tuyển dụng' },
  { code: 'achievements.view', group: 'Content CMS', label: 'Xem vinh danh học viên' },
  { code: 'achievements.create', group: 'Content CMS', label: 'Thêm hồ sơ thành tích' },
  { code: 'achievements.update', group: 'Content CMS', label: 'Cập nhật hồ sơ & trạng thái Consent' },
  { code: 'achievements.publish', group: 'Content CMS', label: 'Xuất bản vinh danh học viên' },

  // 9. Learning Content
  { code: 'materials.view', group: 'Learning Content', label: 'Xem tài liệu học tập' },
  { code: 'materials.create', group: 'Learning Content', label: 'Tạo tài liệu học tập' },
  { code: 'materials.update', group: 'Learning Content', label: 'Cập nhật tài liệu học tập' },
  { code: 'materials.publish', group: 'Learning Content', label: 'Xuất bản tài liệu học tập' },
  { code: 'study_zone.view', group: 'Learning Content', label: 'Xem Study Zone' },
  { code: 'study_zone.create', group: 'Learning Content', label: 'Tạo bài luyện tập Study Zone' },
  { code: 'study_zone.update', group: 'Learning Content', label: 'Biên tập câu hỏi Study Zone' },
  { code: 'study_zone.publish', group: 'Learning Content', label: 'Xuất bản bài Study Zone' },
  { code: 'tests.view', group: 'Learning Content', label: 'Xem đề thi Test Online' },
  { code: 'tests.create', group: 'Learning Content', label: 'Tạo đề thi TOEIC' },
  { code: 'tests.update', group: 'Learning Content', label: 'Biên tập đề thi TOEIC' },
  { code: 'tests.publish', group: 'Learning Content', label: 'Kiểm định & Xuất bản đề thi' },

  // 10. TOEIC Configuration
  { code: 'toeic_config.view', group: 'TOEIC Configuration', label: 'Xem cấu hình thang điểm & quy đổi TOEIC' },
  { code: 'toeic_config.create', group: 'TOEIC Configuration', label: 'Tạo phiên bản cấu hình TOEIC' },
  { code: 'toeic_config.update', group: 'TOEIC Configuration', label: 'Cập nhật bản nháp cấu hình TOEIC' },
  { code: 'toeic_config.activate', group: 'TOEIC Configuration', label: 'Kích hoạt phiên bản cấu hình TOEIC' },

  // 11. Reports
  { code: 'reports.view', group: 'Reports', label: 'Xem báo cáo thống kê tổng hợp' },
] as const

/**
 * PERMISSION REGISTRY CỐ ĐỊNH BẤT BIẾN (FIXED ROLE PERMISSIONS).
 * - Định nghĩa duy nhất bởi đội phát triển, đồng bộ với Backend.
 * - KHÔNG cho phép Admin tự tạo/sửa/ghi đè Permission trên giao diện hoặc Storage.
 * - KHÔNG mặc định ADMIN = ALL_PERMISSIONS.
 */
/* ============================================================================
 * PERMISSION RESOLVER (KIỂM TRA DỰA TRÊN QUYỀN THỰC TẾ TỪ SESSION / BACKEND)
 * ============================================================================ */

type PermissionSubject =
  | Pick<StaffUser, 'permissions' | 'scopes' | 'defaultLandingRoute'>
  | Pick<AuthenticatedStaffSessionDto, 'permissions' | 'scopes' | 'defaultLandingRoute'>
  | null
  | undefined

export function hasPermission(
  subject: PermissionSubject,
  permission: PermissionCode,
): boolean {
  if (!subject) return false
  return subject.permissions.includes(permission)
}

export function hasAnyPermission(
  subject: PermissionSubject,
  permissions: readonly PermissionCode[],
): boolean {
  if (!subject) return false
  return permissions.some((p) => subject.permissions.includes(p))
}

export function hasAllPermissions(
  subject: PermissionSubject,
  permissions: readonly PermissionCode[],
): boolean {
  if (!subject) return false
  return permissions.every((p) => subject.permissions.includes(p))
}

export function getEffectivePermissionScope(
  subject: PermissionSubject,
  permission: PermissionCode,
): PermissionScopeGrant | null {
  if (!subject || !hasPermission(subject, permission)) return null
  return subject.scopes[permission] ?? { type: 'OWN' }
}

const LANDING_ROUTE_CANDIDATES: readonly {
  path: string
  requiredPermissions: readonly PermissionCode[]
}[] = [
  { path: '/dashboard', requiredPermissions: ['dashboard.view'] },
  { path: '/courses', requiredPermissions: ['courses.view'] },
  { path: '/tuition', requiredPermissions: ['tuition.view'] },
  { path: '/training', requiredPermissions: ['training.view'] },
  { path: '/content/center-info', requiredPermissions: ['center_info.view'] },
  { path: '/content/branches', requiredPermissions: ['branches.view'] },
  { path: '/content/news', requiredPermissions: ['news.view'] },
  { path: '/content/jobs', requiredPermissions: ['jobs.view'] },
  { path: '/content/achievements', requiredPermissions: ['achievements.view'] },
  { path: '/learning/materials', requiredPermissions: ['materials.view'] },
  { path: '/learning/study-zone', requiredPermissions: ['study_zone.view'] },
  { path: '/learning/tests', requiredPermissions: ['tests.view'] },
  { path: '/config/toeic', requiredPermissions: ['toeic_config.view'] },
  { path: '/accounts', requiredPermissions: ['student_accounts.view'] },
  { path: '/consultations', requiredPermissions: ['consultations.view'] },
  { path: '/training/schedules', requiredPermissions: ['training.view'] },
  { path: '/reports', requiredPermissions: ['reports.view'] },
]

export function resolveStaffDefaultHomePath(subject: PermissionSubject): string {
  if (!subject) return '/login'
  if (subject.permissions.length === 0) return '/no-access'

  if (subject.defaultLandingRoute) {
    const matchedCandidate = LANDING_ROUTE_CANDIDATES.find(
      (c) => c.path === subject.defaultLandingRoute,
    )
    if (matchedCandidate && hasAllPermissions(subject, matchedCandidate.requiredPermissions)) {
      return matchedCandidate.path
    }
  }

  const firstPermitted = LANDING_ROUTE_CANDIDATES.find((c) =>
    hasAllPermissions(subject, c.requiredPermissions),
  )

  return firstPermitted?.path ?? '/no-access'
}

const VALID_DYNAMIC_STAFF_ROUTE_RULES: readonly {
  pattern: RegExp
  anyPermissions: readonly PermissionCode[]
}[] = [
  { pattern: /^\/learning\/study-zone\/[^/]+$/, anyPermissions: ['study_zone.view'] },
  { pattern: /^\/learning\/tests\/[^/]+$/, anyPermissions: ['tests.view'] },
  { pattern: /^\/admin(\/dashboard)?$/, anyPermissions: ['dashboard.view'] },
  { pattern: /^\/content$/, anyPermissions: ['center_info.view'] },
  { pattern: /^\/learning$/, anyPermissions: ['materials.view'] },
]

export function isPermittedStaffRoute(
  subject: PermissionSubject,
  rawPath: string | null | undefined,
): boolean {
  if (!subject || subject.permissions.length === 0 || typeof rawPath !== 'string' || !rawPath) {
    return false
  }

  const cleanPathname = (rawPath.split('?')[0]?.split('#')[0] ?? '').replace(/\/+$/, '') || '/'
  if (
    cleanPathname === '/' ||
    cleanPathname === '/login' ||
    cleanPathname === '/no-access' ||
    cleanPathname === '/403' ||
    cleanPathname === '/404'
  ) {
    return false
  }

  if (
    cleanPathname === '/profile' ||
    cleanPathname === '/account' ||
    cleanPathname === '/change-password'
  ) {
    return true
  }

  const staticMatch = LANDING_ROUTE_CANDIDATES.find((c) => c.path === cleanPathname)
  if (staticMatch) {
    return hasAllPermissions(subject, staticMatch.requiredPermissions)
  }

  const dynamicMatch = VALID_DYNAMIC_STAFF_ROUTE_RULES.find((rule) =>
    rule.pattern.test(cleanPathname),
  )
  if (dynamicMatch) {
    return hasAnyPermission(subject, dynamicMatch.anyPermissions)
  }

  return false
}
