import type { UnifiedAuthMeResponseDto } from '@english-center/contracts'
import { API_ENDPOINTS } from '@/services/api/endpoints'
import {
  authHttpClient,
  ApiClientError,
  registerClientUnauthorizedHandler,
} from '@/services/api/httpClient'
import { queryClient } from '@/services/api/queryClient'
import { isValidEmail, isValidVnPhone } from '@/utils/validators'
import type {
  AuthActionResponse,
  AuthUser,
  ChangePasswordPayload,
  ForgotPasswordPayload,
  RegisterPayload,
  ResetPasswordPayload,
} from '@/features/auth/types/auth.types'

// Cookie do server cấp xác định phiên. Chỉ giữ hồ sơ đã xác thực trong bộ nhớ của tab.
let currentUser: AuthUser | null = null
const listeners = new Set<() => void>()

function setCurrentUser(user: AuthUser | null) {
  currentUser = user
  for (const listener of listeners) listener()
}

export const authSessionStore = {
  getCurrentUser: () => currentUser,
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
}

registerClientUnauthorizedHandler(() => {
  if (!currentUser) return
  setCurrentUser(null)
  queryClient.clear()
})

export const authValidators = {
  required(value: string, emptyMessage: string): string {
    return value.trim() ? '' : emptyMessage
  },
  email(value: string): string {
    const trimmed = value.trim()
    if (!trimmed) return 'Email không được để trống.'
    return isValidEmail(trimmed) ? '' : 'Email chưa đúng định dạng.'
  },
  username(value: string): string {
    const trimmed = value.trim()
    if (!trimmed) return 'Tên đăng nhập không được để trống.'
    return /^[a-zA-Z0-9._-]{4,28}$/.test(trimmed)
      ? ''
      : 'Tên đăng nhập 4–28 ký tự, chỉ gồm chữ, số, dấu chấm, gạch ngang hoặc gạch dưới.'
  },
  phone(value: string): string {
    const cleaned = value.replace(/\s+/g, '')
    if (!cleaned) return 'Số điện thoại không được để trống.'
    return isValidVnPhone(cleaned) ? '' : 'Số điện thoại chưa hợp lệ (VD: 0987654321).'
  },
  passwordStrength(value: string): string {
    if (!value) return 'Mật khẩu không được để trống.'
    if (value.length < 8 || !/[a-zA-Z]/.test(value) || !/\d/.test(value)) {
      return 'Mật khẩu tối thiểu 8 ký tự, bao gồm cả chữ cái và chữ số.'
    }
    return ''
  },
}

function mapMeToClientAuthUser(me: UnifiedAuthMeResponseDto): AuthUser | null {
  if (me.accountType !== 'STUDENT' || me.portal !== 'CLIENT' || me.user?.status !== 'ACTIVE') {
    return null
  }
  return {
    id: me.user.id,
    username: me.user.username,
    fullName: me.user.displayName,
    email: me.user.email,
    phone: me.user.phone,
    role: 'student',
    accountType: 'STUDENT',
    portal: 'CLIENT',
    accountStatus: me.user.status,
    defaultLandingRoute: me.defaultLandingRoute || '/',
    avatarUrl: me.user.avatarUrl,
    createdAt: me.user.createdAt,
  }
}

async function postAuthAction(endpoint: string, payload: unknown): Promise<AuthActionResponse> {
  try {
    // HTTP client chuyển object payload thành JSON rồi dùng fetch gửi POST đến endpoint.
    return await authHttpClient.post<AuthActionResponse>(endpoint, payload)
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : 'Không thể kết nối máy chủ.' }
  }
}

export const authService = {
  // Đọc cookie qua /auth/me trước khi router quyết định có cho vào cổng học viên.
  async restoreSession(): Promise<void> {
    // Dọn các bản ghi xác thực cũ trên trình duyệt khi chuyển sang phiên cookie.
    try {
      for (const key of ['ec_auth_session_user_v1', 'ec_auth_session_user_v2']) {
        window.localStorage.removeItem(key)
        window.sessionStorage.removeItem(key)
      }
      for (const key of ['ec_auth_registered_users_v2', 'ec_client_dev_cred_digests_v2', 'ec_client_mock_cred_digests_v1']) {
        window.localStorage.removeItem(key)
      }
    } catch {
      // Trình duyệt có thể chặn Web Storage. Vẫn kiểm tra cookie với server.
    }
    try {
      await authService.checkSession()
    } catch (error) {
      if (!(error instanceof ApiClientError && error.status === 401)) throw error
      setCurrentUser(null)
    }
  },

  async checkSession(): Promise<AuthUser | null> {
    const me = await authHttpClient.get<UnifiedAuthMeResponseDto>(API_ENDPOINTS.auth.me)
    const student = mapMeToClientAuthUser(me)
    if (currentUser?.id !== student?.id) queryClient.clear()
    setCurrentUser(student)
    return student
  },

  async register(payload: RegisterPayload): Promise<AuthActionResponse> {
    // Chuẩn bị body cho POST /auth/register. Bỏ khoảng trắng thừa ở thông tin liên hệ,
    // giữ nguyên password và confirmPassword để backend đối chiếu trước khi tạo tài khoản.
    return postAuthAction(API_ENDPOINTS.auth.register, {
      fullName: payload.fullName.trim(),
      username: payload.username.trim(),
      email: payload.email.trim(),
      phone: payload.phone.replace(/\s+/g, ''),
      password: payload.password,
      confirmPassword: payload.confirmPassword,
    })
  },

  requestPasswordReset(payload: ForgotPasswordPayload) {
    return postAuthAction(API_ENDPOINTS.auth.forgotPassword, payload)
  },

  resetPassword(payload: ResetPasswordPayload) {
    return postAuthAction(API_ENDPOINTS.auth.resetPassword, payload)
  },

  changePassword(payload: ChangePasswordPayload) {
    return postAuthAction(API_ENDPOINTS.auth.changePassword, payload)
  },

  async logout(): Promise<void> {
    await authHttpClient.post(API_ENDPOINTS.auth.logout, {})
    setCurrentUser(null)
    queryClient.clear()
  },
}
