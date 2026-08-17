import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

type ApiState = 'checking' | 'up' | 'down'

/**
 * Slice-0 placeholder start page: proves the SPA renders, i18n resolves, and the Worker answers on
 * the same origin. Replaced by the real routes (login / org picker) in slice 1.
 */
export function StartPage() {
  const { t } = useTranslation()
  const [api, setApi] = useState<ApiState>('checking')

  useEffect(() => {
    let cancelled = false
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(() => !cancelled && setApi('up'))
      .catch(() => !cancelled && setApi('down'))
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <main className="min-h-screen flex items-center justify-center p-8">
      <div className="max-w-md w-full bg-white border border-border rounded-card p-8">
        <h1 className="text-3xl font-extrabold mb-2">{t('start.heading')}</h1>
        <p className="text-text-body mb-6">{t('start.intro')}</p>
        <p className="text-sm text-text-muted">
          {t('start.apiStatus')}:{' '}
          <span
            data-testid="api-status"
            className={api === 'up' ? 'text-pass font-semibold' : api === 'down' ? 'text-fail font-semibold' : ''}
          >
            {t(`start.${api}`)}
          </span>
        </p>
      </div>
    </main>
  )
}
