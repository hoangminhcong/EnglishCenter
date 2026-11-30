import {
  ApiClientError,
  createApiClient,
  type ApiEnvelope,
  type QueryParams,
} from '@english-center/api-client'
import { STAFF_API_BASE_URL } from '@/services/api/apiConfig'

export { ApiClientError as StaffApiClientError, type ApiEnvelope, type QueryParams }

type UnauthorizedHandler = (error: ApiClientError) => void
let staffUnauthorizedHandler: UnauthorizedHandler | null = null

export function registerStaffUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  staffUnauthorizedHandler = handler
}

export const staffHttpClient = createApiClient({
  baseUrl: STAFF_API_BASE_URL,
  timeoutMs: 15_000,
  credentials: 'include',
  auth: { onUnauthorized: (error) => staffUnauthorizedHandler?.(error) },
})
