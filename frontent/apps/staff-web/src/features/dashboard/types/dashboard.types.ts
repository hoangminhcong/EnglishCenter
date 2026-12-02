import type { PermissionCode } from '@/types/rbac.types'

export interface DashboardKpiItem {
  id: string
  label: string
  value: string
  subLabel: string
  targetPath: string
  requiredPermission: PermissionCode
}

export interface StaffDashboardOverview {
  kpis: DashboardKpiItem[]
  activity: { label: string; inquiries: number; attempts: number }[]
}
