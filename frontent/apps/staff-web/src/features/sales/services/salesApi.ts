import {
  computeRemainingClassSeats,
  isClassOpenForRegistration,
  type CenterClassOfferingDto,
  type CourseRegistrationDto,
  type SalesConsultationDto,
  type SalesFollowUpDto,
  type SalesLeadDto,
} from '@english-center/contracts'
import {
  getTodayIsoInVietnam,
  isValidEmail,
  isValidFacebookUrl,
  isValidVnPhone,
  toSafeHttpUrl,
} from '@english-center/utils'
import { STAFF_API_ENDPOINTS } from '@/services/api/endpoints'
import { StaffApiClientError, staffHttpClient } from '@/services/api/httpClient'
import { normalizeVnPhone } from '@/shared/utils/staffFormatters'
import {
  REGISTRATION_STATUS_META,
  type AttachCourseInterestInput,
  type CreateConsultationInput,
  type CreateFollowUpInput,
  type CreateLeadInput,
  type DuplicateLeadWarning,
  type PreRegistrationValidationReport,
  type RegistrationDetailBundle,
  type SalesActorContext,
  type SalesDashboardData,
  type SalesLeadDetailBundle,
  type SalesPeriodFilter,
  type TransitionLeadStatusInput,
  type TransitionRegistrationStatusInput,
  type UpdateFollowUpStatusInput,
  type UpdateLeadInput,
  type UpsertCourseRegistrationInput,
} from '@/features/sales/types/sales.types'

function normalizeSafeFacebookUrl(raw?: string): string | undefined {
  const trimmed = raw?.trim()
  if (!trimmed) return undefined
  const safe = toSafeHttpUrl(trimmed)
  if (!safe || safe.startsWith('/')) {
    throw new StaffApiClientError(
      'Liên kết Facebook phải bắt đầu bằng http:// hoặc https://.',
      400,
    )
  }
  if (!isValidFacebookUrl(safe)) {
    throw new StaffApiClientError(
      'Liên kết Facebook không hợp lệ (ví dụ: https://facebook.com/...).',
      400,
    )
  }
  return safe
}

function parseMinutes(hhmm: string): number | null {
  const parts = hhmm.trim().split(':')
  if (parts.length !== 2) return null
  const h = Number(parts[0])
  const m = Number(parts[1])
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null
  return h * 60 + m
}

function extractDayTokens(studyDays: string): string[] {
  const lower = studyDays.toLowerCase()
  const tokens = new Set<string>()
  for (const m of lower.matchAll(/(?:thứ|thu|t)\s*([2-7])\b/g)) {
    tokens.add(`thứ${m[1]}`)
  }
  for (const m of lower.matchAll(/(?:^|[\s,\-/])([2-7])(?=$|[\s,\-/])/g)) {
    tokens.add(`thứ${m[1]}`)
  }
  if (/\bcn\b|chủ\s*nhật|chu\s*nhat/.test(lower)) {
    tokens.add('chủnhật')
  }
  return Array.from(tokens)
}

export function checkClassScheduleConflict(
  candidate: CenterClassOfferingDto,
  existingClasses: readonly CenterClassOfferingDto[],
): CenterClassOfferingDto | null {
  const candDays = extractDayTokens(candidate.studyDays)
  const candStart = parseMinutes(candidate.startTime)
  const candEnd = parseMinutes(candidate.endTime)
  if (candDays.length === 0 || candStart === null || candEnd === null) return null

  for (const other of existingClasses) {
    if (other.id === candidate.id) continue
    if (candidate.endDate && other.startDate > candidate.endDate) continue
    if (other.endDate && candidate.startDate > other.endDate) continue

    const otherDays = extractDayTokens(other.studyDays)
    const shareDay = candDays.some((d) => otherDays.includes(d))
    if (!shareDay) continue

    const oStart = parseMinutes(other.startTime)
    const oEnd = parseMinutes(other.endTime)
    if (oStart === null || oEnd === null) continue

    if (candStart < oEnd && oStart < candEnd) {
      return other
    }
  }
  return null
}

export function evaluatePreRegistrationChecks(params: {
  lead: SalesLeadDto | undefined
  courseExists: boolean
  branchExists: boolean
  selectedClass: CenterClassOfferingDto | undefined
  courseId: string
  branchId: string
  existingLeadRegistrations: readonly CourseRegistrationDto[]
  allClasses: readonly CenterClassOfferingDto[]
  excludeRegistrationId?: string
  todayYmdVn?: string
}): PreRegistrationValidationReport {
  const blockingErrors: string[] = []
  const warnings: string[] = []
  const todayYmd = params.todayYmdVn ?? getTodayIsoInVietnam()

  if (!params.lead) {
    blockingErrors.push('Chưa chọn khách hàng hợp lệ trong CRM.')
  }
  if (!params.courseExists) {
    blockingErrors.push('Khóa học đã chọn không tồn tại hoặc đã ngưng tuyển sinh.')
  }
  if (!params.branchExists) {
    blockingErrors.push('Cơ sở đào tạo đã chọn không tồn tại hoặc đang tạm ngưng.')
  }
  if (!params.selectedClass) {
    blockingErrors.push('Bắt buộc chọn một lớp cụ thể đang nhận đăng ký.')
  } else {
    const cls = params.selectedClass
    if (cls.courseId !== params.courseId) {
      blockingErrors.push('Lớp đã chọn không thuộc khóa học đang đăng ký.')
    }
    if (cls.branchId !== params.branchId) {
      blockingErrors.push('Lớp đã chọn không thuộc cơ sở đã chọn.')
    }
    if (cls.registrationDeadline && cls.registrationDeadline < todayYmd) {
      blockingErrors.push(
        `Lớp đã quá hạn nhận đăng ký (${cls.classCode} – hạn chót ${cls.registrationDeadline}).`,
      )
    }
    if (!isClassOpenForRegistration(cls)) {
      const rem = computeRemainingClassSeats(cls)
      if (rem !== null && rem <= 0) {
        blockingErrors.push(
          `Lớp ${cls.classCode} đã đủ sĩ số (${cls.enrolledStudents}/${cls.maxStudents}).`,
        )
      } else {
        blockingErrors.push(
          `Lớp ${cls.classCode} hiện không ở trạng thái nhận đăng ký (${cls.status}).`,
        )
      }
    }

    const activeRegs = params.existingLeadRegistrations.filter(
      (r) =>
        r.id !== params.excludeRegistrationId &&
        r.status !== 'Cancelled' &&
        r.status !== 'Rejected',
    )

    const duplicateSameClass = activeRegs.find((r) => r.classId === cls.id)
    if (duplicateSameClass) {
      blockingErrors.push(
        `Khách hàng đã có hồ sơ ${duplicateSameClass.registrationCode} (${REGISTRATION_STATUS_META[duplicateSameClass.status].label}) cho chính lớp ${cls.classCode}.`,
      )
    } else {
      const duplicateSameCourse = activeRegs.find((r) => r.courseId === params.courseId)
      if (duplicateSameCourse) {
        blockingErrors.push(
          `Khách hàng đã có hồ sơ đang hoạt động ${duplicateSameCourse.registrationCode} (${REGISTRATION_STATUS_META[duplicateSameCourse.status].label}) cho cùng khóa học này (Lớp ${duplicateSameCourse.snapshot.classCode}).`,
        )
      }
    }

    const activeRegisteredClasses = activeRegs
      .map((r) => params.allClasses.find((c) => c.id === r.classId))
      .filter((c): c is CenterClassOfferingDto => Boolean(c))

    const conflictClass = checkClassScheduleConflict(cls, activeRegisteredClasses)
    if (conflictClass) {
      const conflictTime = conflictClass.endTime
        ? `${conflictClass.startTime}–${conflictClass.endTime}`
        : conflictClass.startTime
      blockingErrors.push(
        `Xung đột lịch học với lớp ${conflictClass.classCode} (${conflictClass.studyDays}, ${conflictTime}) mà khách đã đăng ký.`,
      )
    }

    const remSeats = computeRemainingClassSeats(cls)
    if (remSeats === null) {
      warnings.push(
        `Lớp ${cls.classCode} chưa được cấu hình chỉ tiêu sĩ số tối đa; Giáo vụ sẽ kiểm tra sức chứa phòng học khi duyệt.`,
      )
    } else if (remSeats <= 3) {
      warnings.push(
        `Lớp ${cls.classCode} chỉ còn ${remSeats} chỗ trống. Vui lòng hoàn tất hồ sơ sớm để đảm bảo chỉ tiêu sĩ số của lớp.`,
      )
    }
  }

  return { blockingErrors, warnings }
}

export const salesApi = {
  async getDashboardData(
    params: { period: SalesPeriodFilter; todayYmdVn: string; nowIso: string },
  ): Promise<SalesDashboardData> {
    return staffHttpClient.get<SalesDashboardData>(STAFF_API_ENDPOINTS.sales.dashboard, {
      period: params.period,
    })
  },

  async findDuplicateLeads(
    _actor: SalesActorContext,
    input: { phone: string; email?: string; excludeLeadId?: string },
  ): Promise<DuplicateLeadWarning[]> {
    const normalizedPhone = normalizeVnPhone(input.phone)
    const normalizedEmail = input.email?.trim().toLowerCase() ?? ''

    return staffHttpClient.get<DuplicateLeadWarning[]>(
      `${STAFF_API_ENDPOINTS.sales.leads}/duplicates`,
      {
        phone: normalizedPhone,
        email: normalizedEmail || undefined,
        excludeLeadId: input.excludeLeadId,
      },
    )
  },

  async createLead(_actor: SalesActorContext, input: CreateLeadInput): Promise<SalesLeadDto> {
    const normalizedPhone = normalizeVnPhone(input.phone)
    if (!input.fullName.trim()) {
      throw new StaffApiClientError('Vui lòng nhập họ và tên khách hàng.', 400)
    }
    if (!isValidVnPhone(normalizedPhone)) {
      throw new StaffApiClientError(
        'Số điện thoại không đúng chuẩn 10 chữ số Việt Nam.',
        400,
      )
    }
    if (input.email?.trim() && !isValidEmail(input.email.trim())) {
      throw new StaffApiClientError('Địa chỉ email khách hàng không hợp lệ.', 400)
    }
    const safeFacebookUrl = normalizeSafeFacebookUrl(input.facebookUrl)
    if (!input.learningNeed.trim()) {
      throw new StaffApiClientError('Vui lòng ghi nhận nhu cầu học tập ban đầu của khách.', 400)
    }

    return staffHttpClient.post<SalesLeadDto>(STAFF_API_ENDPOINTS.sales.leads, {
      ...input,
      phone: normalizedPhone,
      facebookUrl: safeFacebookUrl,
    })
  },

  async getLeadDetail(_actor: SalesActorContext, leadId: string): Promise<SalesLeadDetailBundle> {
    return staffHttpClient.get<SalesLeadDetailBundle>(
      STAFF_API_ENDPOINTS.sales.leadDetail(leadId),
    )
  },

  async updateLead(_actor: SalesActorContext, input: UpdateLeadInput): Promise<SalesLeadDto> {
    const normalizedPhone = normalizeVnPhone(input.phone)
    if (!input.fullName.trim() || !isValidVnPhone(normalizedPhone)) {
      throw new StaffApiClientError('Họ tên hoặc số điện thoại cập nhật không hợp lệ.', 400)
    }
    if (input.email?.trim() && !isValidEmail(input.email.trim())) {
      throw new StaffApiClientError('Địa chỉ email không hợp lệ.', 400)
    }
    const safeFacebookUrl = normalizeSafeFacebookUrl(input.facebookUrl)
    if (!input.learningNeed.trim()) {
      throw new StaffApiClientError('Vui lòng ghi nhận nhu cầu học tập của khách hàng.', 400)
    }

    return staffHttpClient.patch<SalesLeadDto>(
      STAFF_API_ENDPOINTS.sales.leadDetail(input.leadId),
      {
        ...input,
        phone: normalizedPhone,
        facebookUrl: safeFacebookUrl,
      },
    )
  },

  async transitionLeadStatus(
    _actor: SalesActorContext,
    input: TransitionLeadStatusInput,
  ): Promise<SalesLeadDto> {
    if (input.toStatus === 'Registered') {
      throw new StaffApiClientError(
        'Trạng thái "Registered" không được đặt thủ công; hệ thống chỉ tự động chuyển khi nộp hồ sơ đăng ký khóa học.',
        400,
      )
    }

    return staffHttpClient.post<SalesLeadDto>(
      `${STAFF_API_ENDPOINTS.sales.leadDetail(input.leadId)}/status`,
      input,
    )
  },

  /**
   * Mỗi lần tư vấn tạo một bản ghi bất biến mới, tuyệt đối không ghi đè lần tư vấn cũ.
   */
  async createConsultation(
    _actor: SalesActorContext,
    input: CreateConsultationInput,
  ): Promise<SalesConsultationDto> {
    if (!input.summary.trim() || !input.identifiedNeed.trim() || !input.outcome.trim()) {
      throw new StaffApiClientError(
        'Vui lòng nhập đầy đủ Nội dung trao đổi, Nhu cầu ghi nhận và Kết quả buổi tư vấn.',
        400,
      )
    }

    return staffHttpClient.post<SalesConsultationDto>(
      STAFF_API_ENDPOINTS.sales.consultations,
      input,
    )
  },

  async createFollowUp(
    _actor: SalesActorContext,
    input: CreateFollowUpInput,
  ): Promise<SalesFollowUpDto> {
    if (!input.dueAt || !input.note.trim()) {
      throw new StaffApiClientError(
        'Vui lòng chọn thời điểm hẹn gọi lại và nội dung cần trao đổi.',
        400,
      )
    }

    const parsedDue = input.dueAt.includes('T')
      ? new Date(input.dueAt)
      : new Date(`${input.dueAt}T09:00:00.000Z`)
    if (Number.isNaN(parsedDue.getTime())) {
      throw new StaffApiClientError('Thời điểm hẹn gọi lại không hợp lệ.', 400)
    }
    const dueIso = parsedDue.toISOString()

    return staffHttpClient.post<SalesFollowUpDto>(STAFF_API_ENDPOINTS.sales.followUps, {
      ...input,
      dueAt: dueIso,
    })
  },

  async updateFollowUpStatus(
    _actor: SalesActorContext,
    input: UpdateFollowUpStatusInput,
  ): Promise<SalesFollowUpDto> {
    return staffHttpClient.patch<SalesFollowUpDto>(
      `${STAFF_API_ENDPOINTS.sales.followUps}/${input.followUpId}/status`,
      { status: input.status },
    )
  },

  async listAccessibleLeads(_actor: SalesActorContext): Promise<SalesLeadDto[]> {
    return staffHttpClient.get<SalesLeadDto[]>(STAFF_API_ENDPOINTS.sales.leads)
  },

  /**
   * Gắn khóa quan tâm vào Lead kèm ghi nhận tư vấn đề xuất (KHÔNG tạo hồ sơ đăng ký hay Enrollment).
   */
  async attachCourseInterestToLead(
    _actor: SalesActorContext,
    input: AttachCourseInterestInput,
  ): Promise<SalesLeadDto> {
    if (!input.proposalReason.trim()) {
      throw new StaffApiClientError('Vui lòng nhập lý do đề xuất khóa học cho khách hàng.', 400)
    }

    return staffHttpClient.post<SalesLeadDto>(
      `${STAFF_API_ENDPOINTS.sales.leadDetail(input.leadId)}/course-interest`,
      input,
    )
  },

  async listRegistrations(_actor: SalesActorContext): Promise<CourseRegistrationDto[]> {
    return staffHttpClient.get<CourseRegistrationDto[]>(STAFF_API_ENDPOINTS.sales.registrations)
  },

  async getRegistrationDetail(
    _actor: SalesActorContext,
    registrationId: string,
  ): Promise<RegistrationDetailBundle> {
    return staffHttpClient.get<RegistrationDetailBundle>(
      STAFF_API_ENDPOINTS.sales.registrationDetail(registrationId),
    )
  },

  async saveOrSubmitRegistration(
    _actor: SalesActorContext,
    input: UpsertCourseRegistrationInput,
  ): Promise<CourseRegistrationDto> {
    if (input.registrationId) {
      return staffHttpClient.put<CourseRegistrationDto>(
        STAFF_API_ENDPOINTS.sales.registrationDetail(input.registrationId),
        input,
      )
    }
    return staffHttpClient.post<CourseRegistrationDto>(
      STAFF_API_ENDPOINTS.sales.registrations,
      input,
    )
  },

  async transitionRegistrationStatus(
    _actor: SalesActorContext,
    input: TransitionRegistrationStatusInput,
  ): Promise<CourseRegistrationDto> {
    if (
      (input.toStatus === 'NeedAdditionalInfo' ||
        input.toStatus === 'Rejected' ||
        input.toStatus === 'Cancelled') &&
      !input.note?.trim()
    ) {
      throw new StaffApiClientError(
        'Vui lòng nhập ghi chú / lý do cụ thể khi Yêu cầu bổ sung, Từ chối hoặc Hủy hồ sơ.',
        400,
      )
    }

    return staffHttpClient.post<CourseRegistrationDto>(
      `${STAFF_API_ENDPOINTS.sales.registrationDetail(input.registrationId)}/status`,
      input,
    )
  },
}
