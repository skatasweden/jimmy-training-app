// API errors → the uniform translated sentence the UI shows when a call fails for a reason the
// page does not handle specifically. A request that never reached the server gets its own message
// ("no connection — try again") so the athlete knows to retry rather than to report a bug; every
// other failure stays on the generic sentence (G8: server error codes are never shown as prose).
import i18next from 'i18next'
import { NetworkError } from './api-client'

export function apiErrorText(err: unknown): string {
  return err instanceof NetworkError ? i18next.t('common:error.network') : i18next.t('common:error.generic')
}
