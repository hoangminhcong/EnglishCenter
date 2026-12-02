import { API_ENDPOINTS } from '@/services/api/endpoints'
import { ApiClientError, httpClient } from '@/services/api/httpClient'
import { queryClient } from '@/services/api/queryClient'
import { CLIENT_QUERY_KEYS } from '@/services/api/queryKeys'
import type {
  AudioPlaybackStatus,
  StartAttemptPayload,
  TestAttempt,
  TestAttemptResult,
  ToeicPartNumber,
} from '@/features/test-online/types/test.types'

function invalidateTestOnlineQueries() {
  void queryClient.invalidateQueries({ queryKey: CLIENT_QUERY_KEYS.testOnline.all })
}

export const attemptApi = {
  /**
   * Kiểm tra xem học viên hiện tại có lượt thi nào đang làm dở (`in_progress`) của đề thi này không.
   */
  async findInProgressAttemptByTestSlug(
    testSlug: string,
    _studentId?: string,
  ): Promise<TestAttempt | null> {
    try {
      return await httpClient.get<TestAttempt | null>(
        API_ENDPOINTS.testOnline.inProgressByTestSlug,
        { testSlug },
      )
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 404) {
        return null
      }
      throw err
    }
  },

  /**
   * Hủy/bỏ lượt thi đang làm dở khi học viên chọn "HỦY" trong hộp thoại tiếp tục bài thi.
   */
  async discardInProgressAttempt(attemptId: string): Promise<void> {
    await httpClient.post(API_ENDPOINTS.testOnline.discardAttempt(attemptId), {})
    invalidateTestOnlineQueries()
    return
  },

  /**
   * Khởi tạo một lượt thi mới (tạo Attempt ID mới, ghi nhận startedAt & deadlineAt).
   */
  async startAttempt(payload: StartAttemptPayload): Promise<TestAttempt> {
    const created = await httpClient.post<TestAttempt>(
      API_ENDPOINTS.testOnline.startAttempt,
      payload,
    )
    invalidateTestOnlineQueries()
    return created
  },

  /**
   * Lấy thông tin lượt thi đang diễn ra hoặc đã hoàn thành theo Attempt ID.
   */
  async getAttemptById(attemptId: string): Promise<TestAttempt | null> {
    try {
      return await httpClient.get<TestAttempt>(API_ENDPOINTS.testOnline.attemptDetail(attemptId))
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 404) {
        return null
      }
      throw err
    }
  },

  /**
   * Lưu tiến độ làm bài (đáp án đã chọn, câu đánh dấu xem lại, Part đang đứng, giai đoạn giới thiệu/câu hỏi).
   */
  async saveAttemptProgress(
    attemptId: string,
    patch: Partial<
      Pick<
        TestAttempt,
        | 'answers'
        | 'flaggedQuestionIds'
        | 'introducedParts'
        | 'currentPartNumber'
        | 'currentStage'
        | 'currentQuestionId'
        | 'listeningCompleted'
        | 'listeningJustCompletedNotice'
      >
    >,
  ): Promise<TestAttempt> {
    return httpClient.patch<TestAttempt>(API_ENDPOINTS.testOnline.saveProgress(attemptId), patch)
  },

  /**
   * Cập nhật trạng thái phát 1 lần của nhóm Audio trong phần Listening.
   */
  async updateAudioStatus(
    attemptId: string,
    audioGroupId: string,
    status: AudioPlaybackStatus,
  ): Promise<TestAttempt | null> {
    return httpClient.patch<TestAttempt>(API_ENDPOINTS.testOnline.saveProgress(attemptId), {
      audioGroupId,
      status,
    })
  },

  /**
   * Đánh dấu học viên đã đọc màn hình giới thiệu của một Part và nhấn "Bắt đầu Part".
   */
  async confirmPartIntroduction(
    attemptId: string,
    partNumber: ToeicPartNumber,
    firstQuestionId?: string,
  ): Promise<TestAttempt> {
    return httpClient.patch<TestAttempt>(API_ENDPOINTS.testOnline.saveProgress(attemptId), {
      action: 'confirm_part_intro',
      partNumber,
      firstQuestionId,
    })
  },

  /**
   * Nộp bài thi chính thức hoặc tự động kết thúc khi hết giờ (expired).
   */
  async submitAttempt(
    attemptId: string,
    reason: 'submitted' | 'expired' = 'submitted',
  ): Promise<TestAttemptResult> {
    let result: TestAttemptResult
    try {
      result = await httpClient.post<TestAttemptResult>(API_ENDPOINTS.testOnline.submitAttempt(attemptId), { reason })
    } catch (error) {
      if (!(error instanceof ApiClientError) || (error.status >= 400 && error.status < 500) ||
        error.code === 'CONFIG_ERROR' || error.code === 'REQUEST_ABORTED') throw error
      // Phản hồi có thể bị mất sau khi giao dịch chấm đã hoàn tất.
      let recorded: TestAttemptResult | null = null
      if (navigator.onLine !== false) recorded = await attemptApi.getAttemptResult(attemptId)
      if (!recorded) throw new Error('Chưa xác nhận được kết quả. Khi có kết nối, bấm gửi lại để kiểm tra cùng lượt thi.')
      result = recorded
    }
    void queryClient.invalidateQueries({ queryKey: CLIENT_QUERY_KEYS.testOnline.all, refetchType: 'none' })
    return result
  },

  /**
   * Lấy kết quả chấm điểm chi tiết của một lượt thi.
   */
  async getAttemptResult(attemptId: string): Promise<TestAttemptResult | null> {
    try {
      return await httpClient.get<TestAttemptResult>(
        API_ENDPOINTS.testOnline.attemptResult(attemptId),
      )
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 404) {
        return null
      }
      throw err
    }
  },
}
