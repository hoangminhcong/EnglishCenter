import type { CourseVisibilityStatus } from '@english-center/contracts'
import { isValidSlug } from '@english-center/utils'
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
    const normalizedSlug = input.slug.trim().toLowerCase()
    const normalizedCode = input.code.trim().toUpperCase()
    const normalizedName = input.name.trim()

    if (!normalizedName || !normalizedCode || !normalizedSlug) {
      throw new StaffApiClientError(
        'Vui lòng nhập đầy đủ Tên khóa học, Mã khóa học và Đường dẫn slug.',
        400,
      )
    }

    if (!isValidSlug(normalizedSlug)) {
      throw new StaffApiClientError(
        'Slug khóa học chỉ được chứa chữ thường a–z, chữ số 0–9 và dấu gạch ngang (-).',
        422,
      )
    }

    if (!Number.isFinite(input.sessionsCount) || input.sessionsCount < 1) {
      throw new StaffApiClientError('Tổng số buổi học phải từ 1 buổi trở lên.', 422)
    }

    if (!Number.isFinite(input.listedTuitionVnd) || input.listedTuitionVnd < 0) {
      throw new StaffApiClientError('Học phí niêm yết không được là số âm.', 422)
    }

    if (input.id) {
      return staffHttpClient.put<ManagedCourseRecord>(
        STAFF_API_ENDPOINTS.courses.detail(input.id),
        input,
      )
    }
    return staffHttpClient.post<ManagedCourseRecord>(STAFF_API_ENDPOINTS.courses.list, input)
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
