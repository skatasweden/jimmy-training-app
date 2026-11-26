// GoTrue errors → uniform translated messages. Raw GoTrue text is English prose and must never
// reach the UI (Language Rules + G8). Login collapses wrong-password / unknown-account /
// unconfirmed into ONE message so the form is not an account-enumeration oracle.
import i18next from 'i18next'

// Simple passwords are fine (Erik, 2026-11-27): 6 is the lowest GoTrue accepts, no character
// classes. Local config.toml and prod `password_min_length` say the same.
export const PASSWORD_MIN_LENGTH = 6

const RATE_LIMIT = new Set(['over_request_rate_limit', 'over_email_send_rate_limit'])

function codeOf(err: unknown): string | undefined {
  return (err as { code?: string } | null | undefined)?.code
}

export function loginErrorText(err: unknown): string {
  if (RATE_LIMIT.has(codeOf(err) ?? '')) return i18next.t('auth:errors.tooManyAttempts')
  return i18next.t('auth:errors.invalidCredentials')
}

export function signupErrorText(err: unknown): string {
  const code = codeOf(err)
  if (code === 'user_already_exists' || code === 'email_exists') return i18next.t('auth:errors.userExists')
  if (code === 'weak_password') return i18next.t('auth:errors.weakPassword')
  if (RATE_LIMIT.has(code ?? '')) return i18next.t('auth:errors.tooManyAttempts')
  return i18next.t('auth:errors.generic')
}

export function passwordErrorText(err: unknown): string {
  const code = codeOf(err)
  if (code === 'weak_password') return i18next.t('auth:errors.weakPassword')
  if (RATE_LIMIT.has(code ?? '')) return i18next.t('auth:errors.tooManyAttempts')
  return i18next.t('auth:errors.generic')
}
