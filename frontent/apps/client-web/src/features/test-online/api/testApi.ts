import { API_ENDPOINTS } from '@/services/api/endpoints'
import { ApiClientError, httpClient } from '@/services/api/httpClient'
import type { Test } from '@/features/test-online/types/test.types'

export const testApi = {
  async getTests(): Promise<Test[]> {
    const list = await httpClient.get<Test[]>(API_ENDPOINTS.testOnline.testsList)
    return list.filter((t) => t.status === 'published')
  },

  async getTestBySlug(slug: string): Promise<Test | null> {
    try {
      return await httpClient.get<Test>(API_ENDPOINTS.testOnline.testDetailBySlug(slug))
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 404) return null
      throw err
    }
  },

  async getTestById(testId: string): Promise<Test | null> {
    try {
      return await httpClient.get<Test>(API_ENDPOINTS.testOnline.testDetailById(testId))
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 404) return null
      throw err
    }
  },
}
