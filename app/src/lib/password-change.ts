import i18next from 'i18next'
import { supabase } from './supabase'
import { authFetch } from './api-client'

/**
 * Password change from a logged-in session — keyholder's reauth-aware flow. Optimistic: try the
 * change; when GoTrue answers `reauthentication_needed` (secure_password_change + session older
 * than 24h) it emails a code (`reauthenticate()`), the UI shows the code field, and the retry
 * carries `nonce`. The code LENGTH is GoTrue config — never hardcoded here or in the UI.
 * (Local config has secure_password_change=false, so locally the change goes straight through.)
 */
export type PasswordChangeResult =
  | { status: 'ok' }
  | { status: 'code_sent' }
  | { status: 'code_required'; message: string }
  | { status: 'bad_code' }
  | { status: 'error'; message: string }

function localize(error: unknown): string {
  switch ((error as { code?: string } | null)?.code) {
    case 'same_password': return i18next.t('account:password.errors.samePassword')
    case 'weak_password': return i18next.t('account:password.errors.weakPassword')
    case 'over_email_send_rate_limit': return i18next.t('account:password.errors.tooManyEmails')
    case 'over_request_rate_limit': return i18next.t('auth:errors.tooManyAttempts')
    case 'session_expired':
    case 'session_not_found': return i18next.t('account:password.errors.sessionExpired')
    default: return i18next.t('account:password.errors.generic')
  }
}

export async function changePassword(newPassword: string, code?: string): Promise<PasswordChangeResult> {
  const nonce = code?.trim()
  const { error } = await supabase.auth.updateUser(nonce ? { password: newPassword, nonce } : { password: newPassword })
  if (!error) {
    authFetch('/api/user/password-changed-event', { method: 'POST' }).catch(() => {})
    return { status: 'ok' }
  }
  const errorCode = (error as { code?: string }).code
  if (errorCode === 'reauthentication_needed') {
    const { error: sendError } = await supabase.auth.reauthenticate()
    if (sendError) return { status: 'code_required', message: localize(sendError) }
    return { status: 'code_sent' }
  }
  if (errorCode === 'reauthentication_not_valid') return { status: 'bad_code' }
  return { status: 'error', message: localize(error) }
}

export async function requestReauthCode(): Promise<{ error: string | null }> {
  const { error } = await supabase.auth.reauthenticate()
  return { error: error ? localize(error) : null }
}
