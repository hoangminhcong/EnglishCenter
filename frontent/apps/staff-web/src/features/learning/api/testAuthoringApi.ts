import type {
  PublicScoreConversionPointDto,
  PublicStudentTestDto,
  PublicTestPartDto,
  TestDifficulty,
} from '@english-center/contracts'
import { isValidSlug } from '@english-center/utils'
import type { VerifiedConversionRow } from '@/features/toeic-config/types/toeicConfig.types'
import { STAFF_API_ENDPOINTS } from '@/services/api/endpoints'
import { StaffApiClientError, staffHttpClient } from '@/services/api/httpClient'
import {
  TOEIC_PARTS_META,
  type AuthoringAnswerKey,
  type AuthoringOption,
  type AuthoringTestPart,
  type AuthoringTestStatus,
  type ManagedToeicTestRecord,
  type TestPublishValidationResult,
  type ToeicPartNumber,
  type ValidationIssue,
} from '@/features/learning/types/testAuthoring.types'

export function clonePartsDeep(parts: readonly AuthoringTestPart[]): AuthoringTestPart[] {
  return parts.map((part) => ({
    ...part,
    groups: part.groups.map((grp) => ({
      ...grp,
      passages: grp.passages ? [...grp.passages] : undefined,
      questions: grp.questions.map((q) => ({
        ...q,
        options: q.options.map((opt) => ({ ...opt })),
      })),
    })),
  }))
}

export function cloneAnswerKeysDeep(
  keys: Readonly<Record<string, AuthoringAnswerKey>>,
): Record<string, AuthoringAnswerKey> {
  const cloned: Record<string, AuthoringAnswerKey> = {}
  for (const [qId, item] of Object.entries(keys)) {
    cloned[qId] = { ...item }
  }
  return cloned
}

export function isBrokenMediaUrl(rawUrl: string): boolean {
  const v = rawUrl.trim()
  if (!v) return false
  const lower = v.toLowerCase()
  if (lower.startsWith('failed:') || lower.includes('upload-failed') || lower === 'error') {
    return true
  }
  return !(
    lower.startsWith('https://') ||
    lower.startsWith('http://') ||
    lower.startsWith('data:') ||
    lower.startsWith('blob:') ||
    lower.startsWith('/')
  )
}

function isBlobMediaUrl(rawUrl: string): boolean {
  return rawUrl.trim().toLowerCase().startsWith('blob:')
}

function collectBrokenMediaErrors(test: ManagedToeicTestRecord): string[] {
  const broken: string[] = []
  if (isBrokenMediaUrl(test.thumbnail)) {
    broken.push('Ảnh đại diện đề thi bị lỗi hoặc sai định dạng URL.')
  }
  for (const part of test.parts) {
    for (const grp of part.groups) {
      if (isBrokenMediaUrl(grp.audioUrl)) {
        broken.push(
          `${part.partName}: Tệp âm thanh nhóm "${grp.groupTitle || grp.id}" bị lỗi tải lên.`,
        )
      }
      if (isBrokenMediaUrl(grp.imageUrl)) {
        broken.push(
          `${part.partName}: Hình ảnh nhóm "${grp.groupTitle || grp.id}" bị lỗi tải lên.`,
        )
      }
      for (const q of grp.questions) {
        if (isBrokenMediaUrl(q.audioUrl)) {
          broken.push(
            `Câu #${q.questionNumber} (Part ${part.partNumber}): Tệp âm thanh bị lỗi tải lên.`,
          )
        }
        if (isBrokenMediaUrl(q.imageUrl)) {
          broken.push(
            `Câu #${q.questionNumber} (Part ${part.partNumber}): Hình ảnh bị lỗi tải lên.`,
          )
        }
      }
    }
  }
  return broken
}

export function createOptionsForPart(
  qId: string,
  partNumber: ToeicPartNumber,
  texts?: readonly string[],
): AuthoringOption[] {
  const labels: readonly ('A' | 'B' | 'C' | 'D')[] =
    partNumber === 2 ? ['A', 'B', 'C'] : ['A', 'B', 'C', 'D']
  return labels.map((label, idx) => ({
    id: `${qId}-${label.toLowerCase()}`,
    label,
    text: texts?.[idx] ?? '',
  }))
}

export function renumberTestQuestions(parts: AuthoringTestPart[]): AuthoringTestPart[] {
  let seq = 0
  return parts.map((part) => ({
    ...part,
    groups: part.groups.map((grp, gIdx) => ({
      ...grp,
      displayOrder: gIdx + 1,
      questions: grp.questions.map((q) => {
        seq += 1
        return {
          ...q,
          partNumber: part.partNumber,
          groupId: grp.id,
          questionNumber: seq,
          displayOrder: seq,
        }
      }),
    })),
  }))
}

export function countTestQuestions(parts: readonly AuthoringTestPart[]): number {
  return parts.reduce(
    (sum, p) => sum + p.groups.reduce((gSum, g) => gSum + g.questions.length, 0),
    0,
  )
}

export function getAuthoringEditableTest(record: ManagedToeicTestRecord): ManagedToeicTestRecord {
  if (!record.workingDraft) return record
  return {
    ...record,
    parts: clonePartsDeep(record.workingDraft.parts),
    answerKeys: cloneAnswerKeysDeep(record.workingDraft.answerKeys),
  }
}

export function isImmutableVersionProtected(record: ManagedToeicTestRecord): boolean {
  return (
    record.status === 'published' ||
    record.attemptsCount > 0 ||
    record.versionHistory.length > 0
  )
}

export function getTargetPublishVersionNumber(record: ManagedToeicTestRecord): number {
  if (record.workingDraft) {
    return record.workingDraft.versionNumber
  }
  if (record.status === 'published' || (record.attemptsCount > 0 && record.status !== 'draft')) {
    return record.activeVersionNumber + 1
  }
  if (record.versionHistory.some((v) => v.versionNumber === record.activeVersionNumber)) {
    return record.activeVersionNumber + 1
  }
  return record.activeVersionNumber
}

export function validateTestBeforePublish(
  test: ManagedToeicTestRecord,
  existingTests?: readonly ManagedToeicTestRecord[],
): TestPublishValidationResult {
  const errors: ValidationIssue[] = []
  const warnings: ValidationIssue[] = []

  if (test.skillCategory !== 'listening_reading') {
    errors.push({
      id: 'err-skill',
      severity: 'error',
      message:
        'Hệ thống khảo thí hiện chỉ phát hành định dạng TOEIC Listening & Reading.',
    })
  }

  const trimmedCode = test.code.trim()
  const trimmedSlug = test.slug.trim()

  if (!trimmedCode || !test.title.trim() || !trimmedSlug) {
    errors.push({
      id: 'err-meta',
      severity: 'error',
      message: 'Thiếu Mã đề thi, Tên đề thi hoặc Đường dẫn Slug.',
    })
  }

  if (trimmedSlug && !isValidSlug(trimmedSlug.toLowerCase())) {
    errors.push({
      id: 'err-slug-format',
      severity: 'error',
      message: 'Đường dẫn Slug chỉ được chứa chữ thường a-z, số 0-9 và dấu gạch ngang (-).',
    })
  }

  if (existingTests) {
    if (
      trimmedCode &&
      existingTests.some(
        (other) =>
          other.id !== test.id &&
          other.code.trim().toUpperCase() === trimmedCode.toUpperCase(),
      )
    ) {
      errors.push({
        id: 'err-dup-code',
        severity: 'error',
        message: `Mã đề thi "${trimmedCode.toUpperCase()}" đã tồn tại trong ngân hàng đề.`,
      })
    }
    if (
      trimmedSlug &&
      existingTests.some(
        (other) =>
          other.id !== test.id &&
          other.slug.trim().toLowerCase() === trimmedSlug.toLowerCase(),
      )
    ) {
      errors.push({
        id: 'err-dup-slug',
        severity: 'error',
        message: `Đường dẫn Slug "${trimmedSlug.toLowerCase()}" đã tồn tại trong ngân hàng đề.`,
      })
    }
  }

  if (isBrokenMediaUrl(test.thumbnail)) {
    errors.push({
      id: 'err-broken-thumb',
      severity: 'error',
      message: 'Ảnh đại diện đề thi bị lỗi tải lên hoặc URL không hợp lệ.',
    })
  }
  if (isBlobMediaUrl(test.thumbnail)) {
    errors.push({
      id: 'err-blob-thumb',
      severity: 'error',
      message:
        'Ảnh đại diện đề thi đang dùng đường dẫn tạm thời. Vui lòng nhập URL bền vững trước khi xuất bản.',
    })
  }

  const computedTotalQuestions = countTestQuestions(test.parts)
  if (computedTotalQuestions === 0) {
    errors.push({
      id: 'err-zero-q',
      severity: 'error',
      message: 'Đề thi chưa có bất kỳ câu hỏi nào.',
    })
  }

  const seenGroupIds = new Set<string>()
  const seenQuestionIds = new Set<string>()
  const seenOptionIds = new Set<string>()

  for (const part of test.parts) {
    const partQuestionCount = part.groups.reduce((s, g) => s + g.questions.length, 0)

    if (test.testType === 'Full Test 7 Parts' && partQuestionCount === 0) {
      errors.push({
        id: `err-empty-part-${part.partNumber}`,
        severity: 'error',
        partNumber: part.partNumber,
        message: `${part.partName}: Đề loại "Full Test 7 Parts" bắt buộc có ít nhất 1 câu hỏi ở mọi Part.`,
      })
    }

    for (const grp of part.groups) {
      if (seenGroupIds.has(grp.id)) {
        errors.push({
          id: `err-dup-grp-${part.partNumber}-${grp.id}`,
          severity: 'error',
          partNumber: part.partNumber,
          message: `${part.partName}: Phát hiện trùng mã định danh nhóm câu hỏi (${grp.id}).`,
        })
      }
      seenGroupIds.add(grp.id)

      if (isBrokenMediaUrl(grp.audioUrl) || isBrokenMediaUrl(grp.imageUrl)) {
        errors.push({
          id: `err-grp-media-${grp.id}`,
          severity: 'error',
          partNumber: part.partNumber,
          message: `${part.partName}: Tệp media của nhóm "${grp.groupTitle || grp.id}" bị lỗi tải lên hoặc sai định dạng.`,
        })
      }
      if (isBlobMediaUrl(grp.audioUrl) || isBlobMediaUrl(grp.imageUrl)) {
        errors.push({
          id: `err-grp-blob-${grp.id}`,
          severity: 'error',
          partNumber: part.partNumber,
          message: `${part.partName}: Tệp media của nhóm "${grp.groupTitle || grp.id}" đang dùng URL tạm thời, không thể xuất bản.`,
        })
      }

      if (grp.questions.length === 0) {
        errors.push({
          id: `err-empty-grp-${grp.id}`,
          severity: 'error',
          partNumber: part.partNumber,
          message: `${part.partName}: Nhóm câu hỏi "${grp.groupTitle || grp.id}" đang rỗng (không có câu hỏi con).`,
        })
      }

      if (
        (part.partNumber === 6 || part.partNumber === 7) &&
        !grp.passageText.trim() &&
        !grp.imageUrl.trim() &&
        !(grp.passages && grp.passages.some((p) => p.trim()))
      ) {
        errors.push({
          id: `err-passage-${grp.id}`,
          severity: 'error',
          partNumber: part.partNumber,
          message: `${part.partName}: Nhóm "${grp.groupTitle}" thiếu nội dung đoạn văn đọc hiểu hoặc ảnh văn bản.`,
        })
      }

      for (const q of grp.questions) {
        const qTag = `Câu #${q.questionNumber} (Part ${part.partNumber})`
        const expectedOpts = part.partNumber === 2 ? 3 : 4

        if (seenQuestionIds.has(q.id)) {
          errors.push({
            id: `err-dup-q-${part.partNumber}-${q.questionNumber}-${q.id}`,
            severity: 'error',
            partNumber: part.partNumber,
            message: `${qTag}: Phát hiện trùng mã định danh câu hỏi (${q.id}).`,
          })
        }
        seenQuestionIds.add(q.id)

        for (const opt of q.options) {
          if (seenOptionIds.has(opt.id)) {
            errors.push({
              id: `err-dup-opt-${q.questionNumber}-${opt.id}`,
              severity: 'error',
              partNumber: part.partNumber,
              message: `${qTag}: Phát hiện trùng mã định danh lựa chọn đáp án (${opt.id}).`,
            })
          }
          seenOptionIds.add(opt.id)
        }

        if (isBrokenMediaUrl(q.audioUrl) || isBrokenMediaUrl(q.imageUrl)) {
          errors.push({
            id: `err-q-media-${q.id}`,
            severity: 'error',
            partNumber: part.partNumber,
            message: `${qTag}: Tệp âm thanh hoặc hình ảnh đính kèm bị lỗi tải lên.`,
          })
        }
        if (isBlobMediaUrl(q.audioUrl) || isBlobMediaUrl(q.imageUrl)) {
          errors.push({
            id: `err-q-blob-${q.id}`,
            severity: 'error',
            partNumber: part.partNumber,
            message: `${qTag}: Tệp âm thanh hoặc hình ảnh đang dùng URL tạm thời, không thể xuất bản.`,
          })
        }

        if (q.groupId !== grp.id) {
          errors.push({
            id: `err-orphan-${q.id}`,
            severity: 'error',
            partNumber: part.partNumber,
            message: `${qTag}: Liên kết nhóm câu hỏi không khớp.`,
          })
        }

        if (q.options.length !== expectedOpts) {
          errors.push({
            id: `err-optcount-${q.id}`,
            severity: 'error',
            partNumber: part.partNumber,
            message: `${qTag}: Yêu cầu đúng ${expectedOpts} lựa chọn đáp án.`,
          })
        }

        if (part.partNumber >= 3 && q.options.some((o) => !o.text.trim())) {
          errors.push({
            id: `err-opttext-${q.id}`,
            severity: 'error',
            partNumber: part.partNumber,
            message: `${qTag}: Các lựa chọn A, B, C, D ở Part ${part.partNumber} không được để trống nội dung.`,
          })
        }

        if (part.partNumber >= 3 && !q.questionText.trim()) {
          errors.push({
            id: `err-stem-${q.id}`,
            severity: 'error',
            partNumber: part.partNumber,
            message: `${qTag}: Thiếu nội dung câu hỏi.`,
          })
        }

        if (part.section === 'listening' && !q.audioUrl.trim() && !grp.audioUrl.trim()) {
          errors.push({
            id: `err-audio-${q.id}`,
            severity: 'error',
            partNumber: part.partNumber,
            message: `${qTag}: Câu hỏi Listening bắt buộc có tệp âm thanh ở cấp Câu hỏi hoặc Nhóm câu hỏi.`,
          })
        }

        if (part.partNumber === 1 && !q.imageUrl.trim()) {
          errors.push({
            id: `err-p1-img-${q.id}`,
            severity: 'error',
            partNumber: 1,
            message: `${qTag}: Câu mô tả tranh Part 1 bắt buộc đính kèm hình ảnh.`,
          })
        }

        const key = test.answerKeys[q.id]
        if (!key || !q.options.some((o) => o.id === key.correctOptionId)) {
          errors.push({
            id: `err-key-${q.id}`,
            severity: 'error',
            partNumber: part.partNumber,
            message: `${qTag}: Chưa thiết lập đáp án đúng hợp lệ.`,
          })
        } else if (!key.explanation.trim()) {
          warnings.push({
            id: `warn-exp-${q.id}`,
            severity: 'warning',
            partNumber: part.partNumber,
            message: `${qTag}: Chưa có lời giải thích chi tiết.`,
          })
        }
      }
    }
  }

  if (computedTotalQuestions > 0 && computedTotalQuestions !== test.standardTotalQuestions) {
    warnings.push({
      id: 'warn-qcount-standard',
      severity: 'warning',
      message: `Số câu thực tế đã nhập (${computedTotalQuestions} câu) khác với chỉ tiêu chuẩn khai báo (${test.standardTotalQuestions} câu).`,
    })
  }

  if (test.generalInstructions.length === 0) {
    warnings.push({
      id: 'warn-instructions',
      severity: 'warning',
      message: 'Chưa nhập hướng dẫn chung trước giờ làm bài.',
    })
  }

  return { errors, warnings, computedTotalQuestions }
}

function mapConversionRowsToPublicPoints(
  rows?: readonly VerifiedConversionRow[],
): PublicScoreConversionPointDto[] {
  const sourceRows = rows ?? []
  if (sourceRows.length > 0) {
    return sourceRows.map((row, idx) => {
      const raw = row.rawCorrectCount ?? idx
      const minRatio = Math.min(1, Math.max(0, raw / 100))
      return {
        minRatio,
        listeningScore: row.listeningScaledScore,
        readingScore: row.readingScaledScore,
      }
    })
  }

  return []
}

function mapAuthoringTestTypeToPublic(
  testType: ManagedToeicTestRecord['testType'],
): PublicStudentTestDto['testType'] {
  if (testType === 'Full Test 7 Parts') return 'full_test'
  if (testType === 'Mini Test') return 'mini_test'
  return 'part_practice'
}

export function projectPublicStudentTestPayload(
  record: ManagedToeicTestRecord,
  activeConversionRows?: readonly VerifiedConversionRow[],
): PublicStudentTestDto {
  const renumbered = renumberTestQuestions(clonePartsDeep(record.parts))
  const totalQuestions = countTestQuestions(renumbered)

  const mappedParts: PublicTestPartDto[] = renumbered.map((part, pIdx) => {
    const meta =
      TOEIC_PARTS_META.find((m) => m.partNumber === part.partNumber) ?? TOEIC_PARTS_META[0]!
    const partQuestions = part.groups.flatMap((g) => g.questions)
    const contentTypesLabel =
      part.partNumber === 1
        ? 'Hình ảnh & Âm thanh'
        : part.partNumber === 2
          ? 'Hỏi – Đáp âm thanh (3 lựa chọn)'
          : part.partNumber <= 4
            ? 'Hội thoại / Bài nói & Nhóm câu hỏi'
            : part.partNumber === 5
              ? 'Trắc nghiệm hoàn thành câu đơn'
              : 'Đoạn văn đọc hiểu & Chùm câu hỏi'

    return {
      id: `${record.id}-part-${part.partNumber}`,
      partNumber: part.partNumber,
      section: part.section,
      title: meta.title,
      englishTitle: meta.englishTitle,
      vietnameseTitle: meta.vietnameseTitle,
      description: part.instructions || meta.defaultInstructions,
      contentTypesLabel,
      questionCount: partQuestions.length,
      standardToeicCount: meta.standardToeicCount,
      suggestedMinutes: meta.suggestedMinutes,
      allowStandaloneSelection: part.allowStandaloneSelection,
      instructions: [part.instructions || meta.defaultInstructions],
      importantNotes:
        part.section === 'listening'
          ? ['Âm thanh phát liên tục ở chế độ thi thật; lắng nghe kỹ trước khi chọn đáp án.']
          : ['Phân bổ thời gian hợp lý để hoàn thành toàn bộ các đoạn văn đọc hiểu.'],
      displayOrder: pIdx + 1,
      questionGroups: part.groups.map((grp) => ({
        id: grp.id,
        partNumber: part.partNumber,
        groupTitle: grp.groupTitle || undefined,
        passage: grp.passageText.trim() || undefined,
        passages:
          grp.passages && grp.passages.some((p) => p.trim())
            ? grp.passages.filter((p) => p.trim())
            : undefined,
        audioUrl: grp.audioUrl.trim() || undefined,
        audioDurationSeconds: grp.audioDurationSeconds,
        imageUrl: grp.imageUrl.trim() || undefined,
        displayOrder: grp.displayOrder,
        questions: grp.questions.map((q) => ({
          id: q.id,
          questionNumber: q.questionNumber,
          questionText: q.questionText,
          audioUrl: q.audioUrl.trim() || undefined,
          audioDurationSeconds: q.audioDurationSeconds,
          imageUrl: q.imageUrl.trim() || undefined,
          displayOrder: q.displayOrder,
          options: q.options.map((opt) => ({
            id: opt.id,
            label: opt.label,
            text: opt.text,
          })),
        })),
      })),
    }
  })

  return {
    id: record.id,
    code: record.code,
    slug: record.slug,
    title: record.title,
    collectionGroup: record.collectionGroup,
    difficulty: record.difficulty,
    testType: mapAuthoringTestTypeToPublic(record.testType),
    duration: record.durationMinutes,
    totalQuestions,
    standardTotalQuestions: record.standardTotalQuestions,
    attemptsCount: record.attemptsCount,
    allowPartSelection: record.allowPartSelection,
    availableDurationOptions: [...record.availableDurationOptions],
    thumbnail: record.thumbnail,
    description: record.description,
    generalInstructions:
      record.generalInstructions.length > 0
        ? [...record.generalInstructions]
        : ['Đọc kỹ hướng dẫn từng phần trước khi bắt đầu làm bài.'],
    status: record.status === 'archived' ? 'hidden' : record.status,
    activeVersionNumber: record.activeVersionNumber,
    scoreScaleVersionCode: record.scoreScaleVersionCode,
    createdAt:
      record.versionHistory[record.versionHistory.length - 1]?.publishedAt ?? record.updatedAt,
    updatedAt: record.updatedAt,
    parts: mappedParts,
    scoreConversionTable: mapConversionRowsToPublicPoints(activeConversionRows),
  }
}

export const testAuthoringApi = {
  async listTests(): Promise<ManagedToeicTestRecord[]> {
    return staffHttpClient.get<ManagedToeicTestRecord[]>(STAFF_API_ENDPOINTS.learning.tests)
  },

  async getTestById(id: string): Promise<ManagedToeicTestRecord> {
    return staffHttpClient.get<ManagedToeicTestRecord>(
      STAFF_API_ENDPOINTS.learning.testDetail(id),
    )
  },

  async createDraftTest(input: {
    code: string
    title: string
    slug: string
    testType: ManagedToeicTestRecord['testType']
    durationMinutes: number
    collectionGroup: string
    difficulty: TestDifficulty
  }): Promise<ManagedToeicTestRecord> {
    const normalizedCode = input.code.trim().toUpperCase()
    const normalizedSlug = input.slug.trim().toLowerCase()
    if (!normalizedCode || !normalizedSlug || !input.title.trim()) {
      throw new StaffApiClientError('Vui lòng nhập đầy đủ Mã đề thi, Tên đề thi và Slug.', 400)
    }
    if (!isValidSlug(normalizedSlug)) {
      throw new StaffApiClientError(
        'Đường dẫn Slug chỉ được chứa chữ thường a-z, số 0-9 và dấu gạch ngang (-).',
        400,
      )
    }

    return staffHttpClient.post<ManagedToeicTestRecord>(STAFF_API_ENDPOINTS.learning.tests, {
      ...input,
      code: normalizedCode,
      slug: normalizedSlug,
    })
  },

  async forkWorkingDraftVersion(id: string): Promise<ManagedToeicTestRecord> {
    return staffHttpClient.post<ManagedToeicTestRecord>(
      STAFF_API_ENDPOINTS.learning.testWorkingDraft(id),
    )
  },

  async discardWorkingDraft(id: string): Promise<ManagedToeicTestRecord> {
    return staffHttpClient.delete<ManagedToeicTestRecord>(
      STAFF_API_ENDPOINTS.learning.testWorkingDraft(id),
    )
  },

  async saveTestAuthoring(
    updatedDraft: ManagedToeicTestRecord,
  ): Promise<{ saved: ManagedToeicTestRecord; forkedNewVersion: boolean }> {
    const normalizedCode = updatedDraft.code.trim().toUpperCase()
    const normalizedSlug = updatedDraft.slug.trim().toLowerCase()
    if (!normalizedCode || !normalizedSlug || !updatedDraft.title.trim()) {
      throw new StaffApiClientError('Mã đề thi, Tên đề thi và Slug không được để trống.', 400)
    }
    if (!isValidSlug(normalizedSlug)) {
      throw new StaffApiClientError(
        'Đường dẫn Slug chỉ được chứa chữ thường a-z, số 0-9 và dấu gạch ngang (-).',
        400,
      )
    }

    const brokenMedia = collectBrokenMediaErrors(updatedDraft)
    if (brokenMedia.length > 0) {
      throw new StaffApiClientError(brokenMedia[0]!, 400)
    }

    return staffHttpClient.put<{ saved: ManagedToeicTestRecord; forkedNewVersion: boolean }>(
      STAFF_API_ENDPOINTS.learning.testDetail(updatedDraft.id),
      {
        ...updatedDraft,
        workingDraft: undefined,
        versionHistory: [],
        code: normalizedCode,
        slug: normalizedSlug,
      },
    )
  },

  async publishTestVersion(
    id: string,
    actorLabel: string,
    changeNote: string,
    expectedUpdatedAt?: string,
  ): Promise<ManagedToeicTestRecord> {
    return staffHttpClient.post<ManagedToeicTestRecord>(
      STAFF_API_ENDPOINTS.learning.testPublish(id),
      { actorLabel, changeNote, expectedUpdatedAt },
    )
  },

  async setTestStatus(id: string, status: AuthoringTestStatus): Promise<ManagedToeicTestRecord> {
    return staffHttpClient.patch<ManagedToeicTestRecord>(
      STAFF_API_ENDPOINTS.learning.testStatus(id),
      { status },
    )
  },

  async cloneTest(id: string): Promise<ManagedToeicTestRecord> {
    return staffHttpClient.post<ManagedToeicTestRecord>(
      STAFF_API_ENDPOINTS.learning.testClone(id),
    )
  },
}
