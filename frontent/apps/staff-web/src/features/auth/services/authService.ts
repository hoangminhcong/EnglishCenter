import type {
  AuthenticatedStaffSessionDto,
  ChangeOwnStaffPasswordRequestDto,
  CompleteFirstLoginPasswordRequestDto,
  StaffLoginOutcomeDto,
  StaffLoginRequestDto,
  StaffOwnProfileBundleDto,
  UpdateOwnStaffProfileRequestDto,
} from '@english-center/contracts'
import { httpAuthAdapter } from '@/features/auth/adapters/httpAuthAdapter'

export const STAFF_AUTH_SYNC_EVENT = 'ec-staff-auth-sync'

export function notifyStaffAuthStateChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(STAFF_AUTH_SYNC_EVENT))
  }
}

export const authService = {
  async login(input: StaffLoginRequestDto): Promise<StaffLoginOutcomeDto> {
    return httpAuthAdapter.login(input)
  },

  async completeFirstLoginPassword(
    input: CompleteFirstLoginPasswordRequestDto,
  ): Promise<AuthenticatedStaffSessionDto> {
    return httpAuthAdapter.completeFirstLoginPassword(input)
  },

  async getMyProfileBundle(): Promise<StaffOwnProfileBundleDto> {
    return httpAuthAdapter.getMyProfileBundle()
  },

  async updateOwnProfile(
    input: UpdateOwnStaffProfileRequestDto,
  ): Promise<StaffOwnProfileBundleDto> {
    const updated = await httpAuthAdapter.updateOwnProfile(input)
    notifyStaffAuthStateChanged()
    return updated
  },

  async changeOwnPassword(input: ChangeOwnStaffPasswordRequestDto): Promise<void> {
    await httpAuthAdapter.changeOwnPassword(input)
  },

  async getCurrentSession(): Promise<AuthenticatedStaffSessionDto | null> {
    return httpAuthAdapter.getCurrentUser()
  },

  async logout(): Promise<void> {
    await httpAuthAdapter.logout()
  },
}
