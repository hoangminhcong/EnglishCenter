import { API_ENDPOINTS } from '@/services/api/endpoints'
import { httpClient } from '@/services/api/httpClient'
import type { Branch } from '@/features/about/types'

export interface BranchQueryOptions {
  scope?: 'all-active' | 'map' | 'schedule'
}

export const branchApi = {
  /**
   * scope = 'map': cơ sở vật lý hiển thị ở trang Hệ thống cơ sở & Footer
   * scope = 'schedule': cơ sở/kênh học hiển thị trên Tab Lịch khai giảng
   */
  async getPublicBranches(options?: BranchQueryOptions): Promise<Branch[]> {
    const scope = options?.scope ?? 'all-active'

    const list = await httpClient.get<Branch[]>(API_ENDPOINTS.branches.publicList, { scope })
    return list.filter((b) => b.isActive).sort((a, b) => a.displayOrder - b.displayOrder)
  },
}
