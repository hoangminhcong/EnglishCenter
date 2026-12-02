import type { CourseVisibilityStatus, ManagedCourseContent } from '@english-center/contracts'
import { STAFF_API_ENDPOINTS } from '@/services/api/endpoints'
import { StaffApiClientError, staffHttpClient } from '@/services/api/httpClient'
import type { CourseLookup, ManagedCourseRecord, UpsertCourseInput } from '@/features/courses/types/courses.types'

export const coursesApi = {
  async listLookup(): Promise<CourseLookup[]> {
    return staffHttpClient.get<CourseLookup[]>(STAFF_API_ENDPOINTS.courses.lookup)
  },

  async listCourses(): Promise<ManagedCourseRecord[]> {
    return staffHttpClient.get<ManagedCourseRecord[]>(STAFF_API_ENDPOINTS.courses.list)
  },

  async upsertCourse(input: UpsertCourseInput): Promise<ManagedCourseRecord> {
    const { code: _code, slug: _slug, ...payload } = input
    if (!payload.name.trim()) throw new StaffApiClientError('Vui lòng nhập tên khóa học.', 400)

    if (!Number.isFinite(input.sessionsCount) || input.sessionsCount < 1) {
      throw new StaffApiClientError('Tổng số buổi học phải từ 1 buổi trở lên.', 422)
    }

    if (!Number.isFinite(input.listedTuitionVnd) || input.listedTuitionVnd < 0) {
      throw new StaffApiClientError('Học phí niêm yết không được là số âm.', 422)
    }

    if (input.id) {
      return staffHttpClient.put<ManagedCourseRecord>(
        STAFF_API_ENDPOINTS.courses.detail(input.id),
        payload,
      )
    }
    return staffHttpClient.post<ManagedCourseRecord>(STAFF_API_ENDPOINTS.courses.list, payload)
  },

  getContent(id: string) {
    return staffHttpClient.get<ManagedCourseContent>(STAFF_API_ENDPOINTS.courses.content(id))
  },

  saveContent(id: string, content: ManagedCourseContent) {
    return staffHttpClient.put<ManagedCourseContent>(STAFF_API_ENDPOINTS.courses.content(id), content)
  },

  async setCourseStatus(
    id: string,
    status: CourseVisibilityStatus,
  ): Promise<ManagedCourseRecord> {
    return staffHttpClient.patch<ManagedCourseRecord>(STAFF_API_ENDPOINTS.courses.status(id), {
      status,
    })
  },
}
