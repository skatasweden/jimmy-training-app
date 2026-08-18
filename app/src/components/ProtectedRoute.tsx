import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'

export function LoadingScreen() {
  const { t } = useTranslation('common')
  return (
    <div className="min-h-[100dvh] flex items-center justify-center">
      <div className="font-mono text-[0.8rem] uppercase tracking-[0.08em] text-muted">{t('loading')}</div>
    </div>
  )
}

/** Signed-out → /login?redirect=<current path>. Only same-origin paths are ever written or read (safeRedirectPath). */
export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth()
  const location = useLocation()
  if (loading) return <LoadingScreen />
  if (!user) {
    const target = location.pathname + location.search
    const qs = target && target !== '/' ? `?redirect=${encodeURIComponent(target)}` : ''
    return <Navigate to={`/login${qs}`} replace />
  }
  return <>{children}</>
}
