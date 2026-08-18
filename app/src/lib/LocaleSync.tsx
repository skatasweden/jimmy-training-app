import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'
import { useProfile } from '@/hooks/useProfile'

/**
 * Applies `profile.locale` to i18next after login, on every device — the profile is the source
 * of truth (CLAUDE.md "Language Rules"). Mounted once in main.tsx, inside AuthProvider, next to
 * BrowserRouter. Renders nothing.
 *
 * `useProfile()` only runs while logged in (the inner component is not mounted otherwise) — a
 * logged-out visitor keeps the detected/localStorage language from `locales/index.ts` untouched
 * and never fires an unauthenticated `/api/user/profile` request.
 */
export function LocaleSync() {
  const { user } = useAuth()
  return user ? <LocaleSyncFromProfile /> : null
}

function LocaleSyncFromProfile() {
  const { i18n } = useTranslation()
  const profile = useProfile()
  const locale = profile.data?.locale

  useEffect(() => {
    if (locale && locale !== i18n.resolvedLanguage) void i18n.changeLanguage(locale)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to the profile's locale changing
  }, [locale])

  return null
}
