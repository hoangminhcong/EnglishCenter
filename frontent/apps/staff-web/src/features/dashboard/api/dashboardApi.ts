import { STAFF_API_ENDPOINTS } from '@/services/api/endpoints'
import { staffHttpClient } from '@/services/api/httpClient'
import type { StaffDashboardOverview } from '@/features/dashboard/types/dashboard.types'

export const dashboardApi = {
  async getOverview(period: '3m' | '6m' = '6m'): Promise<StaffDashboardOverview> {
    return staffHttpClient.get<StaffDashboardOverview>(STAFF_API_ENDPOINTS.dashboard.overview, {
      period,
    })
  },
}
