import { STAFF_API_ENDPOINTS } from '@/services/api/endpoints'
import { StaffApiClientError, staffHttpClient } from '@/services/api/httpClient'
import type {
  EffectiveTuitionPolicy,
  TuitionPolicyRecord,
  TuitionPolicyStatus,
  UpsertTuitionPolicyInput,
} from '@/features/tuition/types/tuition.types'

export function calculateNetTuition(
  listedVnd: number,
  discountPercent: number,
  discountFixedVnd: number,
): number {
  const afterPct = Math.round(listedVnd * (1 - Math.max(0, Math.min(100, discountPercent)) / 100))
  return Math.max(0, afterPct - Math.max(0, discountFixedVnd))
}

export const tuitionApi = {
  async listEffective(): Promise<EffectiveTuitionPolicy[]> {
    return staffHttpClient.get<EffectiveTuitionPolicy[]>(STAFF_API_ENDPOINTS.tuitionPolicies.lookup)
  },

  async listPolicies(): Promise<TuitionPolicyRecord[]> {
    return staffHttpClient.get<TuitionPolicyRecord[]>(STAFF_API_ENDPOINTS.tuitionPolicies.list)
  },

  async upsertPolicy(
    input: UpsertTuitionPolicyInput,
    _actorLabel: string,
  ): Promise<TuitionPolicyRecord> {
    if (!input.policyCode.trim()) {
      throw new StaffApiClientError('Vui lòng nhập mã chính sách học phí.', 400)
    }
    if (!input.courseId.trim()) {
      throw new StaffApiClientError('Vui lòng chọn khóa học áp dụng.', 400)
    }
    if (!input.effectiveFrom.trim()) {
      throw new StaffApiClientError('Vui lòng chọn ngày bắt đầu hiệu lực.', 400)
    }
    if (input.effectiveTo && input.effectiveTo < input.effectiveFrom) {
      throw new StaffApiClientError(
        'Ngày kết thúc hiệu lực không được nhỏ hơn ngày bắt đầu hiệu lực.',
        400,
      )
    }
    if (input.listedTuitionVnd <= 0) {
      throw new StaffApiClientError('Học phí niêm yết phải lớn hơn 0.', 422)
    }

    if (input.id) {
      return staffHttpClient.put<TuitionPolicyRecord>(
        STAFF_API_ENDPOINTS.tuitionPolicies.detail(input.id),
        input,
      )
    }
    return staffHttpClient.post<TuitionPolicyRecord>(
      STAFF_API_ENDPOINTS.tuitionPolicies.list,
      input,
    )
  },

  async setPolicyStatus(
    id: string,
    status: TuitionPolicyStatus,
    _actorLabel: string,
  ): Promise<TuitionPolicyRecord> {
    return staffHttpClient.patch<TuitionPolicyRecord>(
      STAFF_API_ENDPOINTS.tuitionPolicies.status(id),
      { status },
    )
  },
}
