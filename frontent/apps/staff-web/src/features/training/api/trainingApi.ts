import type { CenterClassOfferingDto } from '@english-center/contracts'
import { STAFF_API_ENDPOINTS } from '@/services/api/endpoints'
import { staffHttpClient } from '@/services/api/httpClient'
import type { ActualTrainingClassRecord, PublicOpeningScheduleRecord } from '@/features/training/types/training.types'

export const trainingApi = {
  async listActualClasses(): Promise<ActualTrainingClassRecord[]> {
    return staffHttpClient.get<ActualTrainingClassRecord[]>(STAFF_API_ENDPOINTS.training.classes)
  },

  async listPublicSchedules(): Promise<PublicOpeningScheduleRecord[]> {
    return staffHttpClient.get<PublicOpeningScheduleRecord[]>(
      STAFF_API_ENDPOINTS.training.publicSchedules,
    )
  },

  async listAllCenterClasses(): Promise<CenterClassOfferingDto[]> {
    return staffHttpClient.get<CenterClassOfferingDto[]>(
      STAFF_API_ENDPOINTS.training.centerClasses,
    )
  },
}
