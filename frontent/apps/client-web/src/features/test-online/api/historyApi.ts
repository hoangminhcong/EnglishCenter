import { API_ENDPOINTS } from '@/services/api/endpoints'
import { ApiClientError, httpClient } from '@/services/api/httpClient'
import type { Test, TestAttempt, TestAttemptResult, TestHistoryFilterParams } from '@/features/test-online/types/test.types'

export interface TestHistoryRecord {
  attempt: TestAttempt
  result: TestAttemptResult | null
  attemptSequenceNumber: number // Lần 1, Lần 2, Lần 3 của cùng đề đó
}

export interface TestHistoryDetailPayload {
  attempt: TestAttempt
  result: TestAttemptResult | null
  test: Test | null
}

export const historyApi = {
  /**
   * Lấy toàn bộ lịch sử làm bài của học viên (mỗi lần thi là một bản ghi độc lập có Attempt ID riêng).
   */
  async getHistory(params?: TestHistoryFilterParams): Promise<TestHistoryRecord[]> {
    return httpClient.get<TestHistoryRecord[]>(API_ENDPOINTS.testOnline.historyList, {
      keyword: params?.keyword,
      testSlug: params?.testSlug,
      status: params?.status,
      fromDate: params?.fromDate,
      toDate: params?.toDate,
      sortOrder: params?.sortOrder,
    })
  },

  /**
   * Lấy chi tiết một lượt thi trong lịch sử kèm dữ liệu đề thi (nếu còn khả dụng) để xem lại kết quả.
   */
  async getHistoryDetail(attemptId: string): Promise<TestHistoryDetailPayload | null> {
    try {
      return await httpClient.get<TestHistoryDetailPayload>(
        API_ENDPOINTS.testOnline.historyDetail(attemptId),
      )
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 404) return null
      throw err
    }
  },
}
