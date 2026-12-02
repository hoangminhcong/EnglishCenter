import { API_ENDPOINTS } from '@/services/api/endpoints'
import { httpClient } from '@/services/api/httpClient'
import { branchApi } from '@/features/about/api/branchApi'
import { consultationApi } from '@/features/consultation/api/consultationApi'
import { courseApi } from '@/features/courses/api/courseApi'
import type {
  PublicScheduleItem,
  ScheduleBranch,
  ScheduleConsultationPayload,
  ScheduleCourse,
  ScheduleFilterParams,
  ScheduleReference,
} from '@/features/schedules/types'

export const scheduleApi = {
  getReferences(month: number): Promise<ScheduleReference[]> {
    return httpClient.get<ScheduleReference[]>(API_ENDPOINTS.schedules.references, { month })
  },
  async getBranches(): Promise<ScheduleBranch[]> {
    return branchApi.getPublicBranches({ scope: 'schedule' })
  },

  async getCourses(): Promise<ScheduleCourse[]> {
    return courseApi.getPublicCourses()
  },

  /** Chỉ lịch được công khai (isPublished = true), thuộc khóa học/cơ sở đang hoạt động */
  async getPublicSchedules(params: ScheduleFilterParams): Promise<PublicScheduleItem[]> {
    const list = await httpClient.get<PublicScheduleItem[]>(API_ENDPOINTS.schedules.publicList, {
      branchId: params.branchId,
      month: params.month,
      year: params.year,
      courseId: params.courseId,
    })
    return list
      .filter((s) => s.isPublished)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
  },

  async submitConsultation(payload: ScheduleConsultationPayload): Promise<{ message: string }> {
    return consultationApi.submit({
      source: 'schedule-modal',
      scheduleId: payload.scheduleId,
      fullName: payload.fullName,
      phone: payload.phone,
      email: payload.email,
      courseName: payload.courseName,
      branchName: payload.branchName,
      note: payload.note,
    })
  },
}
