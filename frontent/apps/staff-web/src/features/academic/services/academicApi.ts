import {
  type AcademicRequestStatus,
  type AcademicRequestType,
  type AcademicStudentDto,
  type CenterClassOfferingDto,
  type CourseSyllabusSessionItemDto,
  type CourseSyllabusVersionDto,
  type PlacementContactLogDto,
  type StudentAcademicRequestDto,
  type StudentEnrollmentRecordDto,
  type StudentLearningStatus,
  type TeachingScheduleRequestDto,
} from '@english-center/contracts'
import { getTodayIsoInVietnam, isValidEmail, isValidVnPhone } from '@english-center/utils'
import { STAFF_API_ENDPOINTS } from '@/services/api/endpoints'
import { StaffApiClientError, staffHttpClient } from '@/services/api/httpClient'
import type {
  AcademicClassDetailBundle,
  AcademicDashboardData,
  AcademicStudentDetailBundle,
  EnrichedAcademicClassItem,
  PendingSalesRegistrationItem,
  PlacementQueueCandidate,
  SalesRegistrationReviewDecision,
  UpsertAcademicClassInput,
} from '@/features/academic/types/academic.types'

export interface AcademicActor {
  userId: string
  fullName: string
}

export const academicApi = {
  async getDashboardData(todayYmdVn = getTodayIsoInVietnam()): Promise<AcademicDashboardData> {
    return staffHttpClient.get<AcademicDashboardData>(
      `${STAFF_API_ENDPOINTS.academic.dashboard}?today=${encodeURIComponent(todayYmdVn)}`,
    )
  },

  async listStudents(): Promise<AcademicStudentDto[]> {
    return staffHttpClient.get<AcademicStudentDto[]>(STAFF_API_ENDPOINTS.academic.students)
  },

  async getStudentDetail(studentId: string): Promise<AcademicStudentDetailBundle> {
    return staffHttpClient.get<AcademicStudentDetailBundle>(
      STAFF_API_ENDPOINTS.academic.studentDetail(studentId),
    )
  },

  async createOrUpdateStudent(input: {
    id?: string
    fullName: string
    phone: string
    email?: string
    dateOfBirth?: string
    schoolOrWork?: string
    branchId: string
    currentCourseId?: string
    entryLc: number
    entryRc: number
    goalLc: number
    goalRc: number
    expectedStartMonth?: string
    note?: string
  }): Promise<AcademicStudentDto> {
    const cleanPhone = input.phone.replace(/\s+/g, '')
    const cleanEmail = input.email?.trim().toLowerCase()
    if (!input.fullName.trim()) {
      throw new StaffApiClientError('Vui lòng nhập họ và tên học viên.', 400)
    }
    if (!isValidVnPhone(cleanPhone)) {
      throw new StaffApiClientError('Số điện thoại học viên không hợp lệ (10 chữ số VN).', 400)
    }
    if (cleanEmail && !isValidEmail(cleanEmail)) {
      throw new StaffApiClientError('Địa chỉ email học viên không hợp lệ.', 400)
    }

    if (input.id) {
      return staffHttpClient.put<AcademicStudentDto>(
        STAFF_API_ENDPOINTS.academic.studentDetail(input.id),
        input,
      )
    }
    return staffHttpClient.post<AcademicStudentDto>(STAFF_API_ENDPOINTS.academic.students, input)
  },

  async updateStudentLearningStatus(
    actor: AcademicActor,
    input: {
      studentId: string
      nextStatus: Extract<StudentLearningStatus, 'completed' | 'dropped'>
      note?: string
    },
  ): Promise<AcademicStudentDto> {
    if (input.nextStatus === 'dropped' && !input.note?.trim()) {
      throw new StaffApiClientError('Vui lòng nhập lý do thôi học để lưu vết hồ sơ học vụ.', 400)
    }

    return staffHttpClient.patch<AcademicStudentDto>(
      STAFF_API_ENDPOINTS.academic.studentStatus(input.studentId),
      { ...input, actorUserId: actor.userId },
    )
  },

  async listClasses(): Promise<EnrichedAcademicClassItem[]> {
    return staffHttpClient.get<EnrichedAcademicClassItem[]>(STAFF_API_ENDPOINTS.academic.classes)
  },

  async getClassDetail(classId: string): Promise<AcademicClassDetailBundle> {
    return staffHttpClient.get<AcademicClassDetailBundle>(
      STAFF_API_ENDPOINTS.academic.classDetail(classId),
    )
  },

  async upsertClass(input: UpsertAcademicClassInput): Promise<CenterClassOfferingDto> {
    const normalizedCode = input.classCode.trim().toUpperCase()
    if (!normalizedCode || !input.className.trim()) {
      throw new StaffApiClientError('Vui lòng nhập Mã lớp và Tên lớp học.', 400)
    }
    if (!Number.isFinite(input.maxStudents) || input.maxStudents < 1) {
      throw new StaffApiClientError('Sĩ số tối đa phải từ 1 học viên trở lên.', 400)
    }
    if (input.endDate && input.endDate < input.startDate) {
      throw new StaffApiClientError('Ngày kết thúc lớp không được nhỏ hơn ngày khai giảng.', 400)
    }

    if (input.id) {
      return staffHttpClient.put<CenterClassOfferingDto>(
        STAFF_API_ENDPOINTS.academic.classDetail(input.id),
        input,
      )
    }
    return staffHttpClient.post<CenterClassOfferingDto>(
      STAFF_API_ENDPOINTS.academic.classes,
      input,
    )
  },

  async enrollStudentIntoClass(input: {
    classId: string
    studentId: string
    agreedTuitionVnd?: number
    sourceRegistrationCode?: string
    listedTuitionSnapshotVnd?: number
    discountSnapshotVnd?: number
    tuitionPolicyIdSnapshot?: string
    tuitionPolicyCodeSnapshot?: string
    billingExemptionReason?: 'transfer' | 'retake' | 'return_from_hold'
    note?: string
  }): Promise<StudentEnrollmentRecordDto> {
    return staffHttpClient.post<StudentEnrollmentRecordDto>(
      STAFF_API_ENDPOINTS.academic.classEnroll(input.classId),
      input,
    )
  },

  /**
   * Chuyển lớp cho học viên: bảo toàn 100% lịch sử Enrollment lớp cũ ('transferred'),
   * tạo Enrollment lớp mới ('active', billingExemptionReason: 'transfer'), đồng bộ classId/classCode trên Receivable mở.
   */
  async transferStudentClass(
    _actor: AcademicActor,
    input: {
      studentId: string
      fromClassId: string
      toClassId: string
      reason: string
    },
  ): Promise<void> {
    if (!input.reason.trim()) {
      throw new StaffApiClientError('Bắt buộc nhập lý do chuyển lớp để lưu lịch sử học tập.', 400)
    }
    if (input.fromClassId === input.toClassId) {
      throw new StaffApiClientError('Lớp chuyển đến phải khác lớp hiện tại.', 400)
    }

    await staffHttpClient.post<void>(STAFF_API_ENDPOINTS.academic.classTransfer, input)
    return
  },

  async listAllTeachingRequests(): Promise<TeachingScheduleRequestDto[]> {
    return staffHttpClient.get<TeachingScheduleRequestDto[]>(
      STAFF_API_ENDPOINTS.academic.teachingRequests,
    )
  },

  async reviewTeachingRequest(
    _actor: AcademicActor,
    input: {
      requestId: string
      decision: 'Approved' | 'Rejected'
      reviewNote?: string
    },
  ): Promise<TeachingScheduleRequestDto> {
    if (input.decision === 'Rejected' && !input.reviewNote?.trim()) {
      throw new StaffApiClientError('Vui lòng nhập lý do từ chối nguyện vọng dạy lớp.', 400)
    }

    return staffHttpClient.post<TeachingScheduleRequestDto>(
      STAFF_API_ENDPOINTS.academic.teachingRequestReview(input.requestId),
      input,
    )
  },

  async getPlacementWorkspace(todayYmdVn = getTodayIsoInVietnam()): Promise<{
    candidates: PlacementQueueCandidate[]
    pendingRegistrations: PendingSalesRegistrationItem[]
    openClasses: EnrichedAcademicClassItem[]
    contactLogs: PlacementContactLogDto[]
  }> {
    return staffHttpClient.get<{
      candidates: PlacementQueueCandidate[]
      pendingRegistrations: PendingSalesRegistrationItem[]
      openClasses: EnrichedAcademicClassItem[]
      contactLogs: PlacementContactLogDto[]
    }>(`${STAFF_API_ENDPOINTS.academic.placementQueue}?today=${encodeURIComponent(todayYmdVn)}`)
  },

  async reviewSalesRegistration(
    _actor: AcademicActor,
    input: {
      registrationId: string
      nextStatus: SalesRegistrationReviewDecision
      reviewerNote?: string
    },
  ): Promise<void> {
    if (
      (input.nextStatus === 'NeedAdditionalInfo' || input.nextStatus === 'Rejected') &&
      !input.reviewerNote?.trim()
    ) {
      throw new StaffApiClientError(
        'Bắt buộc nhập ghi chú phản hồi chi tiết khi yêu cầu bổ sung hoặc từ chối hồ sơ đăng ký.',
        400,
      )
    }

    await staffHttpClient.post<void>(
      STAFF_API_ENDPOINTS.academic.registrationReview(input.registrationId),
      input,
    )
    return
  },

  async logPlacementContact(
    _actor: AcademicActor,
    input: {
      targetKey: string
      studentOrLeadName: string
      phone: string
      resultSummary: string
      nextFollowUpDate?: string
      note?: string
    },
  ): Promise<PlacementContactLogDto> {
    if (!input.resultSummary.trim()) {
      throw new StaffApiClientError('Vui lòng nhập kết quả cuộc gọi / liên hệ xếp lớp.', 400)
    }

    return staffHttpClient.post<PlacementContactLogDto>(
      STAFF_API_ENDPOINTS.academic.placementContactLogs,
      input,
    )
  },

  /**
   * Xác nhận xếp lớp chính thức theo tháng:
   * - Nếu từ hồ sơ đăng ký Sale đã duyệt ('Approved'): tạo Học viên (nếu chưa có), tạo Enrollment kèm Snapshot học phí,
   *   tăng sĩ số lớp, và chuyển hồ sơ Sale sang 'Converted'.
   * - Nếu từ Học viên đang chờ xếp lớp (bao gồm quay lại sau bảo lưu): kiểm tra Receivable khóa học hiện có để miễn thu trùng.
   */
  async confirmMonthlyPlacement(
    _actor: AcademicActor,
    input: {
      candidateKey: string
      targetClassId: string
      note?: string
    },
  ): Promise<{ studentCode: string; classCode: string; enrollmentCode: string }> {
    return staffHttpClient.post<{ studentCode: string; classCode: string; enrollmentCode: string }>(
      STAFF_API_ENDPOINTS.academic.placementConfirm,
      input,
    )
  },

  async listAcademicRequests(): Promise<StudentAcademicRequestDto[]> {
    return staffHttpClient.get<StudentAcademicRequestDto[]>(STAFF_API_ENDPOINTS.academic.requests)
  },

  async createAcademicRequest(input: {
    studentId: string
    requestType: AcademicRequestType
    targetClassId?: string
    reason: string
    detailNote: string
    effectiveDate: string
    holdUntilDate?: string
  }): Promise<StudentAcademicRequestDto> {
    if (!input.reason.trim()) {
      throw new StaffApiClientError('Vui lòng nhập lý do gửi yêu cầu học vụ.', 400)
    }

    return staffHttpClient.post<StudentAcademicRequestDto>(
      STAFF_API_ENDPOINTS.academic.requests,
      input,
    )
  },

  async transitionAcademicRequest(
    _actor: AcademicActor,
    input: {
      requestId: string
      toStatus: AcademicRequestStatus
      resolutionNote?: string
      targetClassId?: string
    },
  ): Promise<StudentAcademicRequestDto> {
    return staffHttpClient.post<StudentAcademicRequestDto>(
      STAFF_API_ENDPOINTS.academic.requestStatus(input.requestId),
      input,
    )
  },

  async listCourseSyllabi(): Promise<CourseSyllabusVersionDto[]> {
    return staffHttpClient.get<CourseSyllabusVersionDto[]>(STAFF_API_ENDPOINTS.academic.syllabi)
  },

  async createSyllabusVersion(
    _actor: AcademicActor,
    input: {
      courseId: string
      versionCode: string
      effectiveFrom: string
      summaryNote: string
      cloneFromSyllabusId?: string
    },
  ): Promise<CourseSyllabusVersionDto> {
    if (!input.versionCode.trim() || !input.summaryNote.trim()) {
      throw new StaffApiClientError('Vui lòng nhập Mã phiên bản và Mô tả tóm tắt.', 400)
    }

    return staffHttpClient.post<CourseSyllabusVersionDto>(
      STAFF_API_ENDPOINTS.academic.syllabi,
      input,
    )
  },

  async upsertSyllabusSession(
    _actor: AcademicActor,
    input: {
      syllabusId: string
      session: Omit<CourseSyllabusSessionItemDto, 'id'> & { id?: string }
    },
  ): Promise<CourseSyllabusVersionDto> {
    if (!input.session.topicTitle.trim() || !input.session.learningObjectives.trim()) {
      throw new StaffApiClientError(
        'Vui lòng nhập Chủ đề buổi học và Mục tiêu đầu ra buổi học.',
        400,
      )
    }

    return staffHttpClient.put<CourseSyllabusVersionDto>(
      `${STAFF_API_ENDPOINTS.academic.syllabusDetail(input.syllabusId)}/sessions`,
      input.session,
    )
  },

  async activateSyllabusVersion(
    _actor: AcademicActor,
    syllabusId: string,
  ): Promise<CourseSyllabusVersionDto> {
    return staffHttpClient.post<CourseSyllabusVersionDto>(
      `${STAFF_API_ENDPOINTS.academic.syllabusDetail(syllabusId)}/activate`,
      {},
    )
  },
}
