/**
 * The UI language: one hook to read and change it, and the sync with the account.
 *
 * - Changing is instant (i18next re-renders every `t()`), with no reload.
 * - Signed in, the choice is saved on the account (`user_profiles.locale`) so it follows the
 *   person to every device; on a device, the account's language wins at sign-in.
 * - A choice made on this device before signing in (the start page, the login page) wins over the
 *   account once: it is remembered in `lang-picked` until it has been saved.
 */
import { useCallback, useContext, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { QueryClientContext } from '@tanstack/react-query'
import { useOptionalAuth } from '@/lib/auth'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import { useProfile, useUpdateProfile, type Profile } from '@/hooks/useProfile'
import { DEFAULT_LANGUAGE, LANGUAGES, supportedLanguage, type LanguageCode } from '@/locales/languages'

const PICKED_KEY = 'lang-picked'

function readPicked(): string | null {
  try { return localStorage.getItem(PICKED_KEY) } catch { return null }
}
function writePicked(code: string | null) {
  try { if (code) localStorage.setItem(PICKED_KEY, code); else localStorage.removeItem(PICKED_KEY) } catch { /* private mode */ }
}

export function useLanguage() {
  const { i18n } = useTranslation()
  // optional: the picker also sits on public pages (start, login) with no account and no cache
  const user = useOptionalAuth()?.user ?? null
  const qc = useContext(QueryClientContext)
  const code: LanguageCode = supportedLanguage(i18n.resolvedLanguage) ?? DEFAULT_LANGUAGE

  const setLanguage = useCallback((next: LanguageCode) => {
    if (next === code) return
    void i18n.changeLanguage(next)
    writePicked(next)
    if (!user) return
    apiJson<Profile>('/api/user/profile', { method: 'PATCH', body: JSON.stringify({ locale: next }) })
      .then((profile) => { qc?.setQueryData(qk.profile(), profile); writePicked(null) })
      .catch(() => { /* kept in lang-picked: saved at the next sign-in */ })
  }, [code, i18n, user, qc])

  return { code, languages: LANGUAGES, setLanguage }
}

/** Mounted once inside the signed-in shell: applies the account's language, or saves the device's choice. */
export function useLanguageSync() {
  const { i18n } = useTranslation()
  const profile = useProfile()
  const update = useUpdateProfile()
  const done = useRef(false)
  const locale = profile.data?.locale

  useEffect(() => {
    if (!locale || done.current) return
    done.current = true
    const picked = supportedLanguage(readPicked())
    if (picked && picked !== locale) {
      update.mutate({ locale: picked }, { onSuccess: () => writePicked(null) })
      if (supportedLanguage(i18n.resolvedLanguage) !== picked) void i18n.changeLanguage(picked)
      return
    }
    writePicked(null)
    const account = supportedLanguage(locale)
    if (account && account !== supportedLanguage(i18n.resolvedLanguage)) void i18n.changeLanguage(account)
  }, [locale, i18n, update])
}
