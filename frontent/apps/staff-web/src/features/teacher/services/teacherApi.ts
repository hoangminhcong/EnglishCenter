import {
  TOEIC_EXAM_PART_KEYS,
  type AssessmentCategory,
  type AssignmentTargetScope,
  type ClassScheduleSessionDto,
  type StudentAssessmentGradeDto,
  type TeacherAssignmentRecordDto,
  type TeacherAttendanceStatus,
  type TeacherSubmissionRecordDto,
  type TeachingScheduleRequestDto,
  type TeachingSessionPlanDto,
  type ToeicExamPartBreakdownDto,
} from '@english-center/contracts'
import { getTodayIsoInVietnam, toSafeHttpUrl } from '@english-center/utils'
import { STAFF_API_ENDPOINTS } from '@/services/api/endpoints'
import { StaffApiClientError, staffHttpClient } from '@/services/api/httpClient'
import { toVietnamYmd } from '@/shared/utils/staffFormatters'
import type { DataScope } from '@/types/rbac.types'
import type {
  AssignedTeacherClassItem,
  AssignmentWithSubmissionsItem,
  AttendanceSheetBundle,
  GradebookBundle,
  OpenClassForTeachingItem,
  SessionWithPlanItem,
  StudentProgressSummary,
  TeacherClassDetailBundle,
  TeacherDashboardData,
} from '@/features/teacher/types/teacher.types'

export interface TeacherActor {
  userId: string
  employeeCode: string
  fullName: string
  scope: DataScope
}

interface CreateTeacherAssignmentInput {
  classId: string
  sessionId: string
  code: string
  title: string
  instructions: string
  attachmentUrl?: string
  dueDate: string
  submissionFormat: 'drive_link' | 'lc_rc_sheet' | 'file_url'
  maxScore: number
  isDemoTest?: boolean
  partMaxQuestions?: { lc: number; rc: number }
  targetScope: AssignmentTargetScope
  targetGroupLabel?: string
  targetStudentIds?: string[]
}

interface UpdateTeacherAssignmentInput {
  assignmentId: string
  sessionId: string
  code: string
  title: string
  instructions: string
  attachmentUrl?: string
  dueDate: string
  submissionFormat: 'drive_link' | 'lc_rc_sheet' | 'file_url'
  maxScore: number
  isDemoTest?: boolean
  partMaxQuestions?: { lc: number; rc: number }
  targetScope: AssignmentTargetScope
  targetGroupLabel?: string
  targetStudentIds?: string[]
}

function validateAndNormalizeMaterialLinks(links: readonly string[]): string[] {
  const sanitized: string[] = []
  for (const raw of links) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const safe = toSafeHttpUrl(trimmed)
    if (!safe) {
      throw new StaffApiClientError(
        `Đường dẫn học liệu không hợp lệ (chỉ chấp nhận http/https): ${trimmed}`,
        400,
      )
    }
    sanitized.push(safe)
  }
  return sanitized
}

function validateAssignmentCommonFields(input: {
  code: string
  title: string
  instructions: string
  dueDate: string
  assignedDate: string
  maxScore: number
  isDemoTest?: boolean
  partMaxQuestions?: { lc: number; rc: number }
  attachmentUrl?: string
  targetScope: AssignmentTargetScope
  targetGroupLabel?: string
  targetStudentIds?: string[]
}): {
  normalizedAttachmentUrl: string | undefined
  normalizedTargetIds: string[] | undefined
  normalizedPartMaxQuestions: { lc: number; rc: number } | undefined
} {
  if (!input.code.trim() || !input.title.trim() || !input.instructions.trim()) {
    throw new StaffApiClientError(
      'Vui lòng nhập đầy đủ Mã bài tập, Tiêu đề và Hướng dẫn làm bài.',
      400,
    )
  }
  if (!Number.isFinite(input.maxScore) || input.maxScore <= 0) {
    throw new StaffApiClientError('Thang điểm tối đa phải lớn hơn 0.', 400)
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate.trim())) {
    throw new StaffApiClientError('Định dạng hạn nộp bài không hợp lệ (YYYY-MM-DD).', 400)
  }
  if (input.dueDate.trim() < input.assignedDate) {
    throw new StaffApiClientError(
      `Hạn nộp bài (${input.dueDate}) không được nhỏ hơn ngày giao bài (${input.assignedDate}).`,
      400,
    )
  }

  let normalizedPartMaxQuestions: { lc: number; rc: number } | undefined
  if (input.isDemoTest) {
    const lcMax = Math.round(Number(input.partMaxQuestions?.lc ?? 100))
    const rcMax = Math.round(Number(input.partMaxQuestions?.rc ?? 100))
    if (!Number.isFinite(lcMax) || lcMax <= 0 || !Number.isFinite(rcMax) || rcMax <= 0) {
      throw new StaffApiClientError(
        'Số câu hỏi tối đa phần Listening và Reading của Demo Test phải lớn hơn 0.',
        400,
      )
    }
    normalizedPartMaxQuestions = { lc: lcMax, rc: rcMax }
  }

  let normalizedAttachmentUrl: string | undefined
  if (input.attachmentUrl?.trim()) {
    const safe = toSafeHttpUrl(input.attachmentUrl.trim())
    if (!safe) {
      throw new StaffApiClientError(
        'Đường dẫn tài liệu đính kèm không hợp lệ (chỉ chấp nhận http/https).',
        400,
      )
    }
    normalizedAttachmentUrl = safe
  }

  if (input.targetScope === 'group' && !input.targetGroupLabel?.trim()) {
    throw new StaffApiClientError('Vui lòng nhập tên nhóm học tập trong lớp.', 400)
  }

  let normalizedTargetIds: string[] | undefined
  if (input.targetScope === 'group' || input.targetScope === 'individual_students') {
    const uniqueTargetIds = Array.from(
      new Set((input.targetStudentIds ?? []).map((id) => id.trim()).filter(Boolean)),
    )
    if (uniqueTargetIds.length === 0) {
      throw new StaffApiClientError(
        'Vui lòng chọn ít nhất 1 học viên nhận bài cho nhóm học tập hoặc kèm riêng.',
        400,
      )
    }
    normalizedTargetIds = uniqueTargetIds
  }

  return { normalizedAttachmentUrl, normalizedTargetIds, normalizedPartMaxQuestions }
}

export const teacherApi = {
  async listMyClasses(_actor: TeacherActor): Promise<AssignedTeacherClassItem[]> {
    return staffHttpClient.get<AssignedTeacherClassItem[]>(STAFF_API_ENDPOINTS.teacher.classes)
  },

  async getDashboardData(
    todayYmdVn = getTodayIsoInVietnam(),
  ): Promise<TeacherDashboardData> {
    return staffHttpClient.get<TeacherDashboardData>(STAFF_API_ENDPOINTS.teacher.dashboard, {
      today: todayYmdVn,
    })
  },

  async getClassDetail(_actor: TeacherActor, classId: string): Promise<TeacherClassDetailBundle> {
    return staffHttpClient.get<TeacherClassDetailBundle>(
      STAFF_API_ENDPOINTS.teacher.classDetail(classId),
    )
  },

  async listTeachingPlans(
    _actor: TeacherActor,
    classIdFilter?: string,
  ): Promise<SessionWithPlanItem[]> {
    return staffHttpClient.get<SessionWithPlanItem[]>(STAFF_API_ENDPOINTS.teacher.teachingPlans, {
      classId: classIdFilter && classIdFilter !== 'ALL' ? classIdFilter : undefined,
    })
  },

  async upsertTeachingPlan(
    _actor: TeacherActor,
    input: {
      sessionId: string
      topicTitle: string
      lcContent: string
      rcContent: string
      learningObjectives: string
      materialLinks: string[]
      homeworkBrief?: string
      teacherNote?: string
      completionStatus: 'planned' | 'in_progress' | 'completed'
    },
  ): Promise<TeachingSessionPlanDto> {
    if (!input.topicTitle.trim() || !input.learningObjectives.trim()) {
      throw new StaffApiClientError(
        'Vui lòng nhập đầy đủ Chủ đề giảng dạy và Mục tiêu buổi học.',
        400,
      )
    }
    const sanitizedLinks = validateAndNormalizeMaterialLinks(input.materialLinks)

    return staffHttpClient.put<TeachingSessionPlanDto>(
      STAFF_API_ENDPOINTS.teacher.teachingPlanDetail(input.sessionId),
      {
        ...input,
        topicTitle: input.topicTitle.trim(),
        lcContent: input.lcContent.trim(),
        rcContent: input.rcContent.trim(),
        learningObjectives: input.learningObjectives.trim(),
        materialLinks: sanitizedLinks,
        homeworkBrief: input.homeworkBrief?.trim() || undefined,
        teacherNote: input.teacherNote?.trim() || undefined,
      },
    )
  },

  async getAttendanceSheet(
    _actor: TeacherActor,
    sessionId: string,
    todayYmdVn = getTodayIsoInVietnam(),
  ): Promise<AttendanceSheetBundle> {
    return staffHttpClient.get<AttendanceSheetBundle>(
      STAFF_API_ENDPOINTS.teacher.attendanceSheet(sessionId),
      { today: todayYmdVn },
    )
  },

  async saveSessionAttendance(
    _actor: TeacherActor,
    input: {
      sessionId: string
      todayYmdVn: string
      entries: {
        studentId: string
        status: Exclude<TeacherAttendanceStatus, 'Unmarked'>
        note?: string
      }[]
      editReason?: string
    },
  ): Promise<void> {
    await staffHttpClient.post<void>(STAFF_API_ENDPOINTS.teacher.attendance, input)
    return
  },

  async listAssignments(
    _actor: TeacherActor,
    classIdFilter?: string,
  ): Promise<AssignmentWithSubmissionsItem[]> {
    return staffHttpClient.get<AssignmentWithSubmissionsItem[]>(
      STAFF_API_ENDPOINTS.teacher.assignments,
      {
        classId: classIdFilter && classIdFilter !== 'ALL' ? classIdFilter : undefined,
      },
    )
  },

  async createAssignment(
    _actor: TeacherActor,
    input: CreateTeacherAssignmentInput,
  ): Promise<TeacherAssignmentRecordDto> {
    const nowIso = new Date().toISOString()
    const assignedDate = toVietnamYmd(nowIso)

    const { normalizedAttachmentUrl, normalizedTargetIds, normalizedPartMaxQuestions } =
      validateAssignmentCommonFields({
        code: input.code,
        title: input.title,
        instructions: input.instructions,
        dueDate: input.dueDate,
        assignedDate,
        maxScore: input.maxScore,
        isDemoTest: input.isDemoTest,
        partMaxQuestions: input.partMaxQuestions,
        attachmentUrl: input.attachmentUrl,
        targetScope: input.targetScope,
        targetGroupLabel: input.targetGroupLabel,
        targetStudentIds: input.targetStudentIds,
      })

    return staffHttpClient.post<TeacherAssignmentRecordDto>(
      STAFF_API_ENDPOINTS.teacher.assignments,
      {
        ...input,
        code: input.code.trim().toUpperCase(),
        title: input.title.trim(),
        instructions: input.instructions.trim(),
        attachmentUrl: normalizedAttachmentUrl,
        dueDate: input.dueDate.trim(),
        isDemoTest: Boolean(input.isDemoTest) || undefined,
        partMaxQuestions: normalizedPartMaxQuestions,
        targetGroupLabel:
          input.targetScope === 'group' ? input.targetGroupLabel?.trim() : undefined,
        targetStudentIds: normalizedTargetIds,
      },
    )
  },

  async updateAssignment(
    _actor: TeacherActor,
    input: UpdateTeacherAssignmentInput,
  ): Promise<TeacherAssignmentRecordDto> {
    return staffHttpClient.put<TeacherAssignmentRecordDto>(
      STAFF_API_ENDPOINTS.teacher.assignmentDetail(input.assignmentId),
      input,
    )
  },

  async closeAssignment(
    _actor: TeacherActor,
    input: { assignmentId: string; reason?: string },
  ): Promise<TeacherAssignmentRecordDto> {
    return staffHttpClient.post<TeacherAssignmentRecordDto>(
      STAFF_API_ENDPOINTS.teacher.assignmentClose(input.assignmentId),
      { reason: input.reason?.trim() || undefined },
    )
  },

  async gradeSubmission(
    _actor: TeacherActor,
    input: {
      submissionId: string
      decision: 'Graded' | 'ReturnedForRevision'
      score: number | null
      evaluationOutcome?: 'passed' | 'failed'
      demoScores?: {
        lcScore: number
        rcScore: number
        totalScore: number
        isConfirmedByTeacher: boolean
      }
      teacherFeedback: string
    },
  ): Promise<TeacherSubmissionRecordDto> {
    return staffHttpClient.post<TeacherSubmissionRecordDto>(
      STAFF_API_ENDPOINTS.teacher.submissionGrade(input.submissionId),
      input,
    )
  },

  async getGradebook(
    _actor: TeacherActor,
    filters: { classId: string; category: 'ALL' | AssessmentCategory },
  ): Promise<GradebookBundle> {
    return staffHttpClient.get<GradebookBundle>(STAFF_API_ENDPOINTS.teacher.grades, {
      classId: filters.classId !== 'ALL' ? filters.classId : undefined,
      category: filters.category !== 'ALL' ? filters.category : undefined,
    })
  },

  async upsertAssessmentGrade(
    _actor: TeacherActor,
    input: {
      id?: string
      classId: string
      studentId: string
      category: AssessmentCategory
      assessmentTitle: string
      examDate: string
      maxListeningScore: number
      maxReadingScore: number
      listeningScore: number | null
      readingScore: number | null
      partBreakdown?: ToeicExamPartBreakdownDto
      teacherComment?: string
      changeReason?: string
    },
  ): Promise<StudentAssessmentGradeDto> {
    if (!input.assessmentTitle.trim()) {
      throw new StaffApiClientError('Vui lòng nhập tên bài kiểm tra.', 400)
    }
    if (
      !Number.isFinite(input.maxListeningScore) ||
      input.maxListeningScore <= 0 ||
      !Number.isFinite(input.maxReadingScore) ||
      input.maxReadingScore <= 0
    ) {
      throw new StaffApiClientError(
        'Thang điểm tối đa của Listening và Reading phải lớn hơn 0.',
        400,
      )
    }

    if (
      (input.listeningScore === null && input.readingScore !== null) ||
      (input.listeningScore !== null && input.readingScore === null)
    ) {
      throw new StaffApiClientError(
        'Vui lòng nhập đủ cả điểm Listening và Reading, hoặc bỏ chọn đã chấm để lưu trạng thái Chưa đánh giá.',
        400,
      )
    }

    const validatePart = (val: number | null, maxVal: number, label: string) => {
      if (val === null) return
      if (!Number.isFinite(val) || val < 0 || val > maxVal) {
        throw new StaffApiClientError(
          `Điểm ${label} (${val}) phải nằm trong thang từ 0 đến ${maxVal}.`,
          400,
        )
      }
    }

    validatePart(input.listeningScore, input.maxListeningScore, 'Listening')
    validatePart(input.readingScore, input.maxReadingScore, 'Reading')

    if (
      input.partBreakdown &&
      (input.category === 'mid' || input.category === 'final') &&
      input.listeningScore !== null &&
      input.readingScore !== null
    ) {
      for (const key of TOEIC_EXAM_PART_KEYS) {
        const partItem = input.partBreakdown[key]
        if (
          !partItem ||
          !Number.isFinite(partItem.correct) ||
          !Number.isFinite(partItem.total) ||
          partItem.total <= 0 ||
          partItem.correct < 0 ||
          partItem.correct > partItem.total
        ) {
          throw new StaffApiClientError(
            `Số câu đúng phần ${key.toUpperCase()} không hợp lệ (phải từ 0 đến tổng số câu).`,
            400,
          )
        }
      }
    }

    if (input.id && !input.changeReason?.trim()) {
      throw new StaffApiClientError(
        'Vui lòng nhập lý do điều chỉnh điểm khi cập nhật bản ghi điểm hiện có.',
        400,
      )
    }

    if (input.id) {
      return staffHttpClient.put<StudentAssessmentGradeDto>(
        STAFF_API_ENDPOINTS.teacher.gradeDetail(input.id),
        input,
      )
    }
    return staffHttpClient.post<StudentAssessmentGradeDto>(
      STAFF_API_ENDPOINTS.teacher.grades,
      input,
    )
  },

  async listStudentProgress(
    _actor: TeacherActor,
    classIdFilter?: string,
  ): Promise<StudentProgressSummary[]> {
    return staffHttpClient.get<StudentProgressSummary[]>(STAFF_API_ENDPOINTS.teacher.progress, {
      classId: classIdFilter && classIdFilter !== 'ALL' ? classIdFilter : undefined,
    })
  },

  async getScheduleWorkspace(_actor: TeacherActor): Promise<{
    mySessions: ClassScheduleSessionDto[]
    openClassesNeedingTeacher: OpenClassForTeachingItem[]
    myRequests: TeachingScheduleRequestDto[]
  }> {
    return staffHttpClient.get<{
      mySessions: ClassScheduleSessionDto[]
      openClassesNeedingTeacher: OpenClassForTeachingItem[]
      myRequests: TeachingScheduleRequestDto[]
    }>(STAFF_API_ENDPOINTS.teacher.schedule)
  },

  /**
   * Giảng viên KHÔNG tự phân công mình vào lớp.
   * Thao tác chỉ gửi yêu cầu trạng thái 'Requested' chờ Giáo vụ phê duyệt tại /academic/classes.
   */
  async submitTeachingRequest(
    _actor: TeacherActor,
    input: { classId: string; note: string },
  ): Promise<TeachingScheduleRequestDto> {
    if (!input.note.trim()) {
      throw new StaffApiClientError('Vui lòng ghi rõ lý do / khả năng đáp ứng ca dạy.', 400)
    }

    return staffHttpClient.post<TeachingScheduleRequestDto>(
      STAFF_API_ENDPOINTS.teacher.teachingRequests,
      {
        classId: input.classId,
        note: input.note.trim(),
      },
    )
  },

  async cancelTeachingRequest(
    _actor: TeacherActor,
    requestId: string,
  ): Promise<TeachingScheduleRequestDto> {
    return staffHttpClient.post<TeachingScheduleRequestDto>(
      STAFF_API_ENDPOINTS.teacher.teachingRequestCancel(requestId),
    )
  },
}
