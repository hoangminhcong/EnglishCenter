import { useCallback, useSyncExternalStore } from 'react'
import {
  authService,
  authSessionStore,
} from '@/features/auth/services/authService'

export function useAuth() {
  const user = useSyncExternalStore(authSessionStore.subscribe, authSessionStore.getCurrentUser, () => null)

  const logout = useCallback(async () => {
    await authService.logout()
  }, [])

  const isStudent = Boolean(
    user &&
      user.accountType === 'STUDENT' &&
      user.portal === 'CLIENT' &&
      user.accountStatus === 'ACTIVE',
  )

  return {
    user,
    isAuthenticated: isStudent,
    isStudent,
    logout,
  }
}
