import { STAFF_API_ENDPOINTS } from '@/services/api/endpoints'
import { staffHttpClient } from '@/services/api/httpClient'

export interface ReportsSummaryDto {
  enrollmentTrend6M: { label: string; value: number }[]
  revenueByMonth6M: { label: string; value: number; formattedValue: string }[]
  attendanceByBranch: { label: string; value: number; formattedValue: string }[]
  testOnlineAttemptsByCollection: { label: string; value: number; color: string }[]
  topTestsTable: {
    id: string
    code: string
    title: string
    attempts: number
    totalQuestions: number
    versionNumber: number
    status: string
  }[]
}

export const reportsApi = {
  async getSummary(
    branchFilter: string,
    period: '3m' | '6m' = '6m',
  ): Promise<ReportsSummaryDto> {
    return staffHttpClient.get<ReportsSummaryDto>(STAFF_API_ENDPOINTS.reports.summary, {
      branchId: branchFilter,
      period,
    })
  },
}
