import { useEffect, useState, type ReactNode } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from '@/services/api/queryClient'
import { authService } from '@/features/auth/services/authService'

let initialSession: Promise<void> | undefined

export function AppProviders({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let active = true
    initialSession ??= authService.restoreSession()
    void initialSession.then(() => { if (active) setReady(true) })
    return () => { active = false }
  }, [])
  if (!ready) return <p role="status">Đang kiểm tra phiên đăng nhập...</p>
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}
