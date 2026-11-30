import { useEffect, useState, type ReactNode } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from '@/services/api/queryClient'
import { authService } from '@/features/auth/services/authService'

export function AppProviders({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    let pending = false
    const restore = async () => {
      if (pending) return
      pending = true
      try {
        await authService.restoreSession()
        if (active) {
          setError('')
          setReady(true)
        }
      } catch (failure) {
        if (active) setError(failure instanceof Error ? failure.message : 'Không thể kiểm tra phiên đăng nhập.')
      } finally {
        pending = false
      }
    }
    void restore()
    window.addEventListener('focus', restore)
    return () => {
      active = false
      window.removeEventListener('focus', restore)
    }
  }, [])

  if (error) return <p role="alert">{error} <button onClick={() => window.location.reload()}>Thử lại</button></p>
  if (!ready) return <p role="status">Đang kiểm tra phiên đăng nhập...</p>
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}
