import type { PermissionCode } from '@/types/rbac.types'

export type StaffNavIconName =
  | 'accounts'
  | 'dashboard'
  | 'courses'
  | 'tuition'
  | 'training'
  | 'cms_hub'
  | 'center_info'
  | 'branches'
  | 'news'
  | 'jobs'
  | 'achievements'
  | 'learning_hub'
  | 'materials'
  | 'study_zone'
  | 'tests'
  | 'toeic_config'
  | 'reports'

export type StaffNavGroup =
  | 'Quản trị hệ thống (Admin)'

export interface MenuDefinition {
  key: string
  label: string
  path: string
  end?: boolean
  group: StaffNavGroup
  icon: StaffNavIconName
  requiredPermissions: readonly PermissionCode[]
  anyOfPermissions?: readonly PermissionCode[]
  children?: readonly MenuDefinition[]
}

export const STAFF_NAV_GROUPS_ORDER: readonly StaffNavGroup[] = [
  'Quản trị hệ thống (Admin)',
]

export const STAFF_NAVIGATION_ITEMS: readonly MenuDefinition[] = [
  {
    key: 'dashboard',
    label: 'Admin Dashboard',
    path: '/dashboard',
    group: 'Quản trị hệ thống (Admin)',
    icon: 'dashboard',
    requiredPermissions: ['dashboard.view'],
  },
  {
    key: 'courses',
    label: 'Quản lý khóa học',
    path: '/courses',
    group: 'Quản trị hệ thống (Admin)',
    icon: 'courses',
    requiredPermissions: ['courses.view'],
  },
  {
    key: 'tuition',
    label: 'Chính sách học phí',
    path: '/tuition',
    group: 'Quản trị hệ thống (Admin)',
    icon: 'tuition',
    requiredPermissions: ['tuition.view'],
  },
  {
    key: 'training',
    label: 'Tổng quan đào tạo',
    path: '/training',
    group: 'Quản trị hệ thống (Admin)',
    icon: 'training',
    requiredPermissions: ['training.view'],
  },
  {
    key: 'cms-hub',
    label: 'Nội dung Website (CMS)',
    path: '/content/center-info',
    group: 'Quản trị hệ thống (Admin)',
    icon: 'cms_hub',
    requiredPermissions: ['center_info.view'],
    anyOfPermissions: [
      'center_info.view',
      'branches.view',
      'news.view',
      'jobs.view',
      'achievements.view',
    ],
    children: [
      {
        key: 'center-info',
        label: 'Thông tin trung tâm',
        path: '/content/center-info',
        group: 'Quản trị hệ thống (Admin)',
        icon: 'center_info',
        requiredPermissions: ['center_info.view'],
      },
      {
        key: 'branches',
        label: 'Hệ thống cơ sở',
        path: '/content/branches',
        group: 'Quản trị hệ thống (Admin)',
        icon: 'branches',
        requiredPermissions: ['branches.view'],
      },
      {
        key: 'news',
        label: 'Tin tức & Thông báo',
        path: '/content/news',
        group: 'Quản trị hệ thống (Admin)',
        icon: 'news',
        requiredPermissions: ['news.view'],
      },
      {
        key: 'jobs',
        label: 'Tin tuyển dụng',
        path: '/content/jobs',
        group: 'Quản trị hệ thống (Admin)',
        icon: 'jobs',
        requiredPermissions: ['jobs.view'],
      },
      {
        key: 'achievements',
        label: 'Vinh danh học viên',
        path: '/content/achievements',
        group: 'Quản trị hệ thống (Admin)',
        icon: 'achievements',
        requiredPermissions: ['achievements.view'],
      },
    ],
  },
  {
    key: 'learning-hub',
    label: 'Học liệu & Test Online',
    path: '/learning/materials',
    group: 'Quản trị hệ thống (Admin)',
    icon: 'learning_hub',
    requiredPermissions: ['materials.view'],
    anyOfPermissions: ['materials.view', 'study_zone.view', 'tests.view'],
    children: [
      {
        key: 'materials',
        label: 'Tài liệu học tập',
        path: '/learning/materials',
        group: 'Quản trị hệ thống (Admin)',
        icon: 'materials',
        requiredPermissions: ['materials.view'],
      },
      {
        key: 'study-zone',
        label: 'Study Zone',
        path: '/learning/study-zone',
        group: 'Quản trị hệ thống (Admin)',
        icon: 'study_zone',
        requiredPermissions: ['study_zone.view'],
      },
      {
        key: 'tests',
        label: 'Đề thi Test Online',
        path: '/learning/tests',
        group: 'Quản trị hệ thống (Admin)',
        icon: 'tests',
        requiredPermissions: ['tests.view'],
      },
    ],
  },
  {
    key: 'toeic-config',
    label: 'Cấu hình TOEIC',
    path: '/config/toeic',
    group: 'Quản trị hệ thống (Admin)',
    icon: 'toeic_config',
    requiredPermissions: ['toeic_config.view'],
  },
  {
    key: 'reports',
    label: 'Báo cáo thống kê',
    path: '/reports',
    group: 'Quản trị hệ thống (Admin)',
    icon: 'reports',
    requiredPermissions: ['reports.view'],
  },

  { key: 'schedules', label: 'Tạo lịch khai giảng', path: '/training/schedules', group: 'Quản trị hệ thống (Admin)', icon: 'training', requiredPermissions: ['training.view'] },
  { key: 'accounts', label: 'Quản lý tài khoản', path: '/accounts', group: 'Quản trị hệ thống (Admin)', icon: 'accounts', requiredPermissions: ['student_accounts.view'] },
  { key: 'consultations', label: 'Đăng ký tư vấn', path: '/consultations', group: 'Quản trị hệ thống (Admin)', icon: 'news', requiredPermissions: ['consultations.view'] },
]


function flattenNavItems(items: readonly MenuDefinition[]): MenuDefinition[] {
  const flat: MenuDefinition[] = []
  for (const item of items) {
    if (item.children && item.children.length > 0) {
      flat.push(...item.children)
    } else {
      flat.push(item)
    }
  }
  return flat
}

export function resolveBreadcrumbMeta(pathname: string): {
  group: string
  label: string
  parent?: { label: string; path: string }
} | null {
  if (pathname === '/profile') {
    return {
      group: 'Tài khoản cá nhân',
      label: 'Thông tin tài khoản & Đổi mật khẩu',
    }
  }

  const allLeafItems = flattenNavItems(STAFF_NAVIGATION_ITEMS)
  const exact = allLeafItems.find((item) => item.path === pathname)
  if (exact) {
    return { group: exact.group, label: exact.label }
  }

  if (pathname.startsWith('/learning/tests/')) {
    return {
      group: 'Quản trị hệ thống (Admin)',
      label: 'Soạn thảo & Kiểm định đề thi',
      parent: { label: 'Đề thi Test Online', path: '/learning/tests' },
    }
  }

  if (pathname.startsWith('/learning/study-zone/')) {
    return {
      group: 'Quản trị hệ thống (Admin)',
      label: 'Biên tập bài luyện tập',
      parent: { label: 'Study Zone', path: '/learning/study-zone' },
    }
  }

  return null
}
