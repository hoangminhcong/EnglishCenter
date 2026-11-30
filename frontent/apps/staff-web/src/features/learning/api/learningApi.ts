import { isValidSlug, slugifyVi } from '@english-center/utils'
import { STAFF_API_ENDPOINTS } from '@/services/api/endpoints'
import { StaffApiClientError, staffHttpClient } from '@/services/api/httpClient'
import type {
  ManagedMaterialRecord,
  ManagedStudyExerciseRecord,
  ManagedStudyTopicRecord,
  StudyZoneCategoryMeta,
} from '@/features/learning/types/learning.types'

export function validateStudyExerciseForPublish(
  exercise: ManagedStudyExerciseRecord,
  context?: {
    existingExercises?: readonly ManagedStudyExerciseRecord[]
    topics?: readonly ManagedStudyTopicRecord[]
  },
): string[] {
  const errors: string[] = []
  const trimmedCode = exercise.code.trim()
  const trimmedSlug = exercise.slug.trim()

  if (!trimmedCode) errors.push('Thiếu mã bài luyện tập.')
  if (!trimmedSlug) {
    errors.push('Thiếu đường dẫn Slug bài luyện tập.')
  } else if (!isValidSlug(trimmedSlug.toLowerCase())) {
    errors.push('Đường dẫn Slug bài luyện tập chỉ được chứa a-z, 0-9 và dấu gạch ngang (-).')
  }
  if (!exercise.title.trim()) errors.push('Thiếu tiêu đề bài luyện tập.')
  if (!exercise.topicId.trim()) errors.push('Chưa chọn chủ đề học tập.')

  if (context?.existingExercises) {
    if (
      trimmedCode &&
      context.existingExercises.some(
        (other) =>
          other.id !== exercise.id &&
          other.code.trim().toUpperCase() === trimmedCode.toUpperCase(),
      )
    ) {
      errors.push(`Mã bài luyện tập "${trimmedCode.toUpperCase()}" đã tồn tại.`)
    }
    if (
      trimmedSlug &&
      context.existingExercises.some(
        (other) =>
          other.id !== exercise.id &&
          other.slug.trim().toLowerCase() === trimmedSlug.toLowerCase(),
      )
    ) {
      errors.push(`Đường dẫn Slug "${trimmedSlug.toLowerCase()}" đã tồn tại.`)
    }
  }

  if (context?.topics && exercise.topicId.trim()) {
    const matchedTopic = context.topics.find((t) => t.id === exercise.topicId)
    if (!matchedTopic) {
      errors.push('Chủ đề gắn kèm không tồn tại trong hệ thống Study Zone.')
    } else if (matchedTopic.category !== exercise.category) {
      errors.push(
        `Chủ đề "${matchedTopic.title}" thuộc danh mục "${matchedTopic.category}", không khớp với danh mục bài tập "${exercise.category}".`,
      )
    }
  }

  if (exercise.questions.length === 0) {
    errors.push('Bài luyện tập phải có ít nhất 1 câu hỏi trước khi xuất bản.')
  }

  const seenQuestionIds = new Set<string>()
  const seenOptionIds = new Set<string>()

  exercise.questions.forEach((q, idx) => {
    const qLabel = `Câu #${idx + 1}`
    if (seenQuestionIds.has(q.id)) {
      errors.push(`${qLabel}: Trùng mã định danh câu hỏi (${q.id}).`)
    }
    seenQuestionIds.add(q.id)

    for (const opt of q.options) {
      if (seenOptionIds.has(opt.id)) {
        errors.push(`${qLabel}: Trùng mã định danh lựa chọn đáp án (${opt.id}).`)
      }
      seenOptionIds.add(opt.id)
    }

    if (!q.questionText.trim() && !q.audioUrl.trim()) {
      errors.push(`${qLabel}: Phải có nội dung câu hỏi hoặc tệp âm thanh.`)
    }
    if (exercise.category === 'listening' && !q.audioUrl.trim()) {
      errors.push(`${qLabel}: Danh mục Luyện nghe bắt buộc có tệp âm thanh.`)
    }
    if (
      q.audioUrl.trim().toLowerCase().startsWith('blob:') ||
      q.imageUrl.trim().toLowerCase().startsWith('blob:')
    ) {
      errors.push(
        `${qLabel}: Tệp media đang ở dạng đường dẫn tạm thời, vui lòng đính kèm URL hợp lệ trước khi xuất bản.`,
      )
    }
    if (q.options.length < 2 || q.options.length > 4 || q.options.some((opt) => !opt.text.trim())) {
      errors.push(`${qLabel}: Cần có từ 2 đến 4 lựa chọn đáp án và không được để trống nội dung.`)
    }
    const key = exercise.answerKeys[q.id]
    if (!key || !q.options.some((o) => o.id === key.correctOptionId)) {
      errors.push(`${qLabel}: Chưa chọn đáp án đúng hợp lệ.`)
    }
  })
  return errors
}

export const learningApi = {
  async listMaterials(): Promise<ManagedMaterialRecord[]> {
    return staffHttpClient.get<ManagedMaterialRecord[]>(STAFF_API_ENDPOINTS.learning.materials)
  },

  async upsertMaterial(
    input: Omit<ManagedMaterialRecord, 'id' | 'updatedAt'> & { id?: string },
  ): Promise<ManagedMaterialRecord> {
    const normalizedCode = input.code.trim().toUpperCase()
    const normalizedSlug = slugifyVi(input.slug || input.code)

    if (!normalizedCode || !input.title.trim() || !normalizedSlug || !isValidSlug(normalizedSlug)) {
      throw new StaffApiClientError('Vui lòng nhập đầy đủ Mã học liệu, Tiêu đề và Slug hợp lệ.', 400)
    }

    if (input.accessScope === 'by_course' && !input.courseId?.trim()) {
      throw new StaffApiClientError('Vui lòng chọn Khóa học áp dụng cho học liệu.', 400)
    }
    if (input.accessScope === 'by_class' && !input.classId?.trim()) {
      throw new StaffApiClientError('Vui lòng chọn Lớp đào tạo áp dụng cho học liệu.', 400)
    }

    if (input.status === 'published') {
      if (!input.media || !input.media.url.trim() || input.media.status === 'failed') {
        throw new StaffApiClientError(
          'Học liệu bắt buộc đính kèm tệp media hợp lệ trước khi Xuất bản.',
          400,
        )
      }
    }

    const sanitizedPayload = {
      ...input,
      code: normalizedCode,
      slug: normalizedSlug,
      title: input.title.trim(),
    }

    if (input.id) {
      return staffHttpClient.put<ManagedMaterialRecord>(
        STAFF_API_ENDPOINTS.learning.materialDetail(input.id),
        sanitizedPayload,
      )
    }
    return staffHttpClient.post<ManagedMaterialRecord>(
      STAFF_API_ENDPOINTS.learning.materials,
      sanitizedPayload,
    )
  },

  async listSzCategories(): Promise<StudyZoneCategoryMeta[]> {
    return staffHttpClient.get<StudyZoneCategoryMeta[]>(
      STAFF_API_ENDPOINTS.learning.studyZoneCategories,
    )
  },

  async updateSzCategoryMeta(
    slug: StudyZoneCategoryMeta['slug'],
    patch: Pick<StudyZoneCategoryMeta, 'name' | 'description' | 'isActive'>,
  ): Promise<StudyZoneCategoryMeta[]> {
    return staffHttpClient.put<StudyZoneCategoryMeta[]>(
      STAFF_API_ENDPOINTS.learning.studyZoneCategoryDetail(slug),
      patch,
    )
  },

  async listSzTopics(): Promise<ManagedStudyTopicRecord[]> {
    return staffHttpClient.get<ManagedStudyTopicRecord[]>(
      STAFF_API_ENDPOINTS.learning.studyZoneTopics,
    )
  },

  async upsertSzTopic(
    input: Omit<ManagedStudyTopicRecord, 'id'> & { id?: string },
  ): Promise<ManagedStudyTopicRecord> {
    const normalizedTitle = input.title.trim()
    const normalizedSlug = slugifyVi(input.slug || normalizedTitle)

    if (!normalizedTitle || !normalizedSlug || !isValidSlug(normalizedSlug)) {
      throw new StaffApiClientError('Vui lòng nhập Tên chủ đề và Slug hợp lệ.', 400)
    }

    const payload = {
      ...input,
      title: normalizedTitle,
      slug: normalizedSlug,
    }

    if (input.id) {
      return staffHttpClient.put<ManagedStudyTopicRecord>(
        STAFF_API_ENDPOINTS.learning.studyZoneTopicDetail(input.id),
        payload,
      )
    }
    return staffHttpClient.post<ManagedStudyTopicRecord>(
      STAFF_API_ENDPOINTS.learning.studyZoneTopics,
      payload,
    )
  },

  async listSzExercises(): Promise<ManagedStudyExerciseRecord[]> {
    return staffHttpClient.get<ManagedStudyExerciseRecord[]>(
      STAFF_API_ENDPOINTS.learning.studyZoneExercises,
    )
  },

  async getSzExerciseById(id: string): Promise<ManagedStudyExerciseRecord> {
    return staffHttpClient.get<ManagedStudyExerciseRecord>(
      STAFF_API_ENDPOINTS.learning.studyZoneExerciseDetail(id),
    )
  },

  async saveSzExercise(
    input: Omit<ManagedStudyExerciseRecord, 'id' | 'updatedAt'> & { id?: string },
  ): Promise<ManagedStudyExerciseRecord> {
    const normalizedCode = input.code.trim().toUpperCase()
    const normalizedSlug = slugifyVi(input.slug || input.code)

    if (!normalizedCode || !normalizedSlug || !isValidSlug(normalizedSlug) || !input.title.trim()) {
      throw new StaffApiClientError(
        'Vui lòng nhập đầy đủ Mã bài tập, Tiêu đề và Đường dẫn Slug.',
        400,
      )
    }
    if (!input.topicId.trim()) {
      throw new StaffApiClientError('Bài luyện tập bắt buộc gắn với một Chủ đề hợp lệ.', 400)
    }

    const sanitized = {
      ...input,
      code: normalizedCode,
      slug: normalizedSlug,
      title: input.title.trim(),
      description: input.description?.trim() || undefined,
    }

    if (sanitized.status === 'published') {
      const tempRecord: ManagedStudyExerciseRecord = {
        ...sanitized,
        id: input.id ?? 'temp',
        updatedAt: '',
      }
      const errs = validateStudyExerciseForPublish(tempRecord)
      if (errs.length > 0) {
        throw new StaffApiClientError(errs[0] ?? 'Bài luyện tập chưa đủ điều kiện xuất bản.', 400)
      }
    }
    if (input.id) {
      return staffHttpClient.put<ManagedStudyExerciseRecord>(
        STAFF_API_ENDPOINTS.learning.studyZoneExerciseDetail(input.id),
        sanitized,
      )
    }
    return staffHttpClient.post<ManagedStudyExerciseRecord>(
      STAFF_API_ENDPOINTS.learning.studyZoneExercises,
      sanitized,
    )
  },
}
