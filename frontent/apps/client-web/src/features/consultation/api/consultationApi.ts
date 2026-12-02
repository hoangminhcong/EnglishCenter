import { API_ENDPOINTS } from '@/services/api/endpoints'
import { httpClient } from '@/services/api/httpClient'
import type { CreateConsultationRequest } from '@/features/consultation/types'

const SUCCESS_MESSAGE = 'Đăng ký thành công! English Center sẽ liên hệ tư vấn cho bạn trong thời gian sớm nhất.'

export const consultationApi = {
  /** Khách gửi đăng ký tư vấn (Form cuối trang hoặc Modal Lịch khai giảng). Thông tin được hiển thị cho Admin. */
  async submit(payload: CreateConsultationRequest): Promise<{ message: string }> {
    const result = await httpClient.post<{ message?: string } | null>(API_ENDPOINTS.consultations.submit, payload)
    return { message: result?.message ?? SUCCESS_MESSAGE }
  },
}
