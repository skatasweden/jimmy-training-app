import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { useRestoreSession } from '@/hooks/useSessions'
import { useStartFlow } from '@/features/train/session/useStartFlow'

/** The refusals with words of their own; anything else is the general sentence. */
const REFUSALS: Record<string, string> = { session_in_progress: 'session_in_progress', session_replaced: 'invalid_transition' }

/**
 * Take a session back (POST …/restore). A finished one that was deleted is in the list again; an
 * `unfinished` one (thrown away, or stopped) is in progress again, so it opens like every session
 * that starts (useStartFlow: with another session going it asks what to do with that one first).
 * A refusal is said in words, by the session it belongs to (`error.id`).
 */
export function useBringBack(orgId: string, onBack?: () => void) {
  const { t } = useTranslation(['sessions'])
  const restore = useRestoreSession(orgId)
  const flow = useStartFlow(orgId)
  const [error, setError] = useState<{ id: string; text: string } | null>(null)

  async function bringBack(id: string, unfinished: boolean) {
    setError(null)
    const run = async () => {
      const s = await restore.mutateAsync(id)
      onBack?.()
      return s
    }
    const onError = (err: unknown) => {
      const known = err instanceof ApiError ? REFUSALS[err.code] : undefined
      setError({ id, text: known ? t(`sessions:errors.${known}`) : apiErrorText(err) })
    }
    if (unfinished) await flow.begin(run, onError)
    else await run().catch(onError)
  }

  return { bringBack, busy: restore.isPending || flow.busy, error, sheet: flow.sheet }
}
