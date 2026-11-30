import {
  getTodayIsoInVietnam,
  isIsoDateExpiredInVietnam,
  isValidEmail,
  isValidSlug,
  slugifyVi,
  toSafeHttpUrl,
} from '@english-center/utils'
import { type CenterInfoSettings } from '@/config/center.config'
import { STAFF_API_ENDPOINTS } from '@/services/api/endpoints'
import { StaffApiClientError, staffHttpClient } from '@/services/api/httpClient'
import type {
  AchievementInput,
  BranchOption,
  ManagedAchievementRecord,
  ManagedBranchRecord,
  ManagedJobRecord,
  ManagedNewsRecord,
} from '@/features/content/types/cms.types'

export function formatAnonymizedStudentName(fullName: string, anonymize: boolean): string {
  if (!anonymize) return fullName
  const parts = fullName.trim().split(/\s+/)
  if (parts.length <= 1) return fullName
  const first = parts[0] ?? ''
  const last = parts[parts.length - 1] ?? ''
  const middleInitials = parts
    .slice(1, -1)
    .map((p) => `${p.charAt(0).toUpperCase()}.`)
    .join(' ')
  return [first, middleInitials, `${last.charAt(0).toUpperCase()}.`].filter(Boolean).join(' ')
}

export const cmsApi = {
  async getCenterInfo(): Promise<CenterInfoSettings> {
    return staffHttpClient.get<CenterInfoSettings>(STAFF_API_ENDPOINTS.cms.centerInfo)
  },

  async updateCenterInfo(
    next: Omit<CenterInfoSettings, 'updatedAt' | 'updatedBy'>,
    _actorLabel: string,
  ): Promise<CenterInfoSettings> {
    return staffHttpClient.put<CenterInfoSettings>(STAFF_API_ENDPOINTS.cms.centerInfo, next)
  },

  async listActiveBranches(): Promise<BranchOption[]> {
    return staffHttpClient.get<BranchOption[]>(STAFF_API_ENDPOINTS.cms.publicBranches)
  },

  async listBranches(): Promise<ManagedBranchRecord[]> {
    return staffHttpClient.get<ManagedBranchRecord[]>(STAFF_API_ENDPOINTS.cms.branches)
  },

  async upsertBranch(
    input: Omit<ManagedBranchRecord, 'displayOrder'> & { displayOrder?: number },
    isEdit: boolean,
  ): Promise<ManagedBranchRecord> {
    const trimmedEmail = input.email.trim()
    if (trimmedEmail && !isValidEmail(trimmedEmail)) {
      throw new StaffApiClientError('Email cơ sở không đúng định dạng hợp lệ.', 400)
    }

    if (isEdit) {
      return staffHttpClient.put<ManagedBranchRecord>(
        STAFF_API_ENDPOINTS.cms.branchDetail(input.id),
        input,
      )
    }
    return staffHttpClient.post<ManagedBranchRecord>(STAFF_API_ENDPOINTS.cms.branches, input)
  },

  async listNews(): Promise<ManagedNewsRecord[]> {
    return staffHttpClient.get<ManagedNewsRecord[]>(STAFF_API_ENDPOINTS.cms.news)
  },

  async upsertNews(
    input: Omit<ManagedNewsRecord, 'id' | 'updatedAt'> & { id?: string },
  ): Promise<ManagedNewsRecord> {
    const normalizedSlug = slugifyVi(input.slug || input.title)
    if (!input.title.trim() || !normalizedSlug || !isValidSlug(normalizedSlug)) {
      throw new StaffApiClientError('Tiêu đề và Đường dẫn Slug bài viết không hợp lệ.', 400)
    }
    if (input.blocks.length === 0) {
      throw new StaffApiClientError('Bài viết tin tức phải có ít nhất 1 khối nội dung.', 400)
    }
    for (const blk of input.blocks) {
      if ((blk.type === 'heading' || blk.type === 'paragraph') && !blk.text.trim()) {
        throw new StaffApiClientError('Không được để trống nội dung văn bản trong khối bài viết.', 400)
      }
      if (blk.type === 'list' && blk.items.map((i) => i.trim()).filter(Boolean).length === 0) {
        throw new StaffApiClientError('Khối danh sách phải có ít nhất 1 ý nội dung.', 400)
      }
      if (blk.type === 'link' && (!blk.label.trim() || !toSafeHttpUrl(blk.href.trim()))) {
        throw new StaffApiClientError('Khối liên kết phải có nhãn và URL http/https hợp lệ.', 400)
      }
      if (
        blk.type === 'image' &&
        (!blk.src.trim() || (!toSafeHttpUrl(blk.src.trim()) && !blk.src.startsWith('data:image/')))
      ) {
        throw new StaffApiClientError('Khối hình ảnh phải có URL ảnh hợp lệ.', 400)
      }
    }

    if (input.status === 'scheduled') {
      const todayVn = getTodayIsoInVietnam()
      if (!input.publishedDate || input.publishedDate <= todayVn) {
        throw new StaffApiClientError(
          `Bài viết hẹn giờ đăng phải chọn ngày đăng sau hôm nay (${todayVn}).`,
          400,
        )
      }
    }

    const sanitized = {
      ...input,
      title: input.title.trim(),
      slug: normalizedSlug,
    }

    if (input.id) {
      return staffHttpClient.put<ManagedNewsRecord>(
        STAFF_API_ENDPOINTS.cms.newsDetail(encodeURIComponent(input.id)),
        sanitized,
      )
    }
    return staffHttpClient.post<ManagedNewsRecord>(STAFF_API_ENDPOINTS.cms.news, sanitized)
  },

  async listJobs(): Promise<ManagedJobRecord[]> {
    return staffHttpClient.get<ManagedJobRecord[]>(STAFF_API_ENDPOINTS.cms.jobs)
  },

  async upsertJob(
    input: Omit<ManagedJobRecord, 'id' | 'updatedAt'> & { id?: string },
  ): Promise<ManagedJobRecord> {
    const normalizedSlug = slugifyVi(input.slug || input.title)
    if (!input.title.trim() || !normalizedSlug || !isValidSlug(normalizedSlug)) {
      throw new StaffApiClientError('Chức danh tuyển dụng và Đường dẫn Slug không hợp lệ.', 400)
    }
    if (input.description.length === 0 || input.requirements.length === 0) {
      throw new StaffApiClientError(
        'Tin tuyển dụng bắt buộc có Mô tả công việc và Yêu cầu ứng viên.',
        400,
      )
    }
    if (
      input.status === 'published' &&
      (!input.deadline || isIsoDateExpiredInVietnam(input.deadline))
    ) {
      throw new StaffApiClientError(
        'Không thể đăng công khai tin tuyển dụng có hạn nộp hồ sơ đã qua.',
        400,
      )
    }

    const sanitized = {
      ...input,
      title: input.title.trim(),
      slug: normalizedSlug,
    }

    if (input.id) {
      return staffHttpClient.put<ManagedJobRecord>(
        STAFF_API_ENDPOINTS.cms.jobDetail(encodeURIComponent(input.id)),
        sanitized,
      )
    }
    return staffHttpClient.post<ManagedJobRecord>(STAFF_API_ENDPOINTS.cms.jobs, sanitized)
  },

  async listAchievements(): Promise<ManagedAchievementRecord[]> {
    return staffHttpClient.get<ManagedAchievementRecord[]>(STAFF_API_ENDPOINTS.cms.achievements)
  },

  async upsertAchievement(
    input: AchievementInput,
  ): Promise<ManagedAchievementRecord> {
    const normalizedSlug = slugifyVi(input.slug || input.studentFullName)
    if (!input.studentFullName.trim() || !normalizedSlug || !isValidSlug(normalizedSlug)) {
      throw new StaffApiClientError('Vui lòng nhập Họ tên học viên và Đường dẫn Slug hợp lệ.', 400)
    }

    if (
      input.listeningScore < 5 ||
      input.listeningScore > 495 ||
      input.listeningScore % 5 !== 0 ||
      input.readingScore < 5 ||
      input.readingScore > 495 ||
      input.readingScore % 5 !== 0
    ) {
      throw new StaffApiClientError(
        'Điểm Listening và Reading TOEIC phải nằm trong khoảng 5–495 và chia hết cho 5.',
        400,
      )
    }

    if (input.publicConsentGranted && !input.consentNote.trim()) {
      throw new StaffApiClientError(
        'Bắt buộc nhập ghi chú căn cứ đồng ý công khai khi bật xác nhận đồng ý.',
        400,
      )
    }

    if (input.status === 'published' && !input.publicConsentGranted) {
      throw new StaffApiClientError(
        'Không thể công khai thành tích học viên khi chưa có xác nhận đồng ý công khai.',
        400,
      )
    }

    const sanitized = {
      ...input,
      studentFullName: input.studentFullName.trim(),
      slug: normalizedSlug,
      totalScore: input.listeningScore + input.readingScore,
    }

    if (input.id) {
      return staffHttpClient.put<ManagedAchievementRecord>(
        STAFF_API_ENDPOINTS.cms.achievementDetail(encodeURIComponent(input.id)),
        sanitized,
      )
    }
    return staffHttpClient.post<ManagedAchievementRecord>(
      STAFF_API_ENDPOINTS.cms.achievements,
      sanitized,
    )
  },

  async revokeAchievementConsent(
    id: string,
    reasonNote: string,
  ): Promise<ManagedAchievementRecord> {
    return staffHttpClient.post<ManagedAchievementRecord>(
      STAFF_API_ENDPOINTS.cms.achievementRevokeConsent(encodeURIComponent(id)),
      { reasonNote },
    )
  },
}
