import { useQuery } from '@tanstack/react-query'
import type { PublicCenterInfoDto } from '@english-center/contracts'
import { API_ENDPOINTS } from '@/services/api/endpoints'
import { httpClient } from '@/services/api/httpClient'

export function useCenterInfo() {
  return useQuery({
    queryKey: ['public', 'center-info'],
    queryFn: () => httpClient.get<PublicCenterInfoDto>(API_ENDPOINTS.centerInfo),
  })
}
