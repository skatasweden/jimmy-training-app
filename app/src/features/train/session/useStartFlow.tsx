import { useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { Sheet } from '@/components/ui/Sheet'
import { ApiError } from '@/lib/api-client'
import { useOrgHref } from '@/lib/org-href'
import { useEndSession, useSession, type Session } from '@/hooks/useSessions'
import { useContentName } from '@/hooks/useContentName'

/**
 * THE way every "start" button opens a session (Idag, the bonus list, the program page, Favoriter,
 * Rätta in Historik). It runs the start; when the server answers 409 session_in_progress it asks
 * what to do with the session that is already running:
 *
 *   Pausa   → that session is abandoned (its logs kept, shown as "Ej klart"; its plan item stays
 *             planned), then the new one starts.
 *   Avsluta → that session is completed with what is logged, then the new one starts.
 *   Avbryt  → nothing happens.
 *
 * Both outcomes are existing server transitions (abandon / complete, `useEndSession`) followed by
 * the same start again — no second engine. On success it opens the training page.
 */
type Run = () => Promise<Session>
type OnError = (err: unknown) => void

export function useStartFlow(orgId: string) {
  const navigate = useNavigate()
  const href = useOrgHref()
  const [conflict, setConflict] = useState<{ openId: string; run: Run; onError: OnError } | null>(null)
  const [busy, setBusy] = useState(false)

  const attempt = useCallback(async (run: Run, onError: OnError, askOnConflict: boolean) => {
    setBusy(true)
    try {
      const s = await run()
      setConflict(null)
      navigate(href(`/train/session/${s.id}`))
    } catch (err) {
      const openId = err instanceof ApiError && err.code === 'session_in_progress' ? (err.body as { session_id?: string } | undefined)?.session_id : undefined
      if (openId && askOnConflict) setConflict({ openId, run, onError })
      else { setConflict(null); onError(err) }
    } finally {
      setBusy(false)
    }
  }, [href, navigate])

  const begin = useCallback((run: Run, onError: OnError) => attempt(run, onError, true), [attempt])
  const close = useCallback(() => setConflict(null), [])

  const sheet: ReactNode = conflict ? (
    <SwitchSessionSheet
      orgId={orgId}
      sessionId={conflict.openId}
      onEnded={() => void attempt(conflict.run, conflict.onError, false)}
      onFailed={(err) => { setConflict(null); conflict.onError(err) }}
      onCancel={close}
    />
  ) : null

  return { begin, busy, sheet }
}

function SwitchSessionSheet({ orgId, sessionId, onEnded, onFailed, onCancel }: {
  orgId: string; sessionId: string; onEnded: () => void; onFailed: (err: unknown) => void; onCancel: () => void
}) {
  const names = useContentName()
  const { t } = useTranslation(['sessions', 'common'])
  const open = useSession(orgId, sessionId)
  const end = useEndSession(orgId)
  const [busy, setBusy] = useState(false)

  async function choose(how: 'pause' | 'finish') {
    setBusy(true)
    try {
      await end.mutateAsync({ sessionId, how })
      onEnded()
    } catch (err) {
      setBusy(false)
      onFailed(err)
    }
  }

  const choice = (how: 'pause' | 'finish') => (
    <button
      type="button"
      onClick={() => void choose(how)}
      disabled={busy}
      data-testid={`switch-${how}`}
      className="flex min-h-[64px] w-full flex-col items-center justify-center rounded-full bg-paper-2 px-5 py-2 text-ink active:bg-paper-3 disabled:opacity-50 [touch-action:manipulation]"
    >
      <span className="text-[1rem] font-semibold">{t(`sessions:switch.${how}`)}</span>
      <span className="text-[0.8rem] text-muted">{t(`sessions:switch.${how}Hint`)}</span>
    </button>
  )

  return (
    <Sheet label={t('sessions:switch.title')} closeLabel={t('common:actions.close')} onClose={onCancel}>
      {open.data?.workout?.name ? <p className="mt-1 truncate text-[0.95rem] text-muted">{names.workout(open.data.workout)}</p> : null}
      <div className="mt-5 flex flex-col gap-3">
        {choice('pause')}
        {choice('finish')}
        <button type="button" onClick={onCancel} disabled={busy} className="min-h-[48px] w-full text-[0.95rem] font-medium text-muted [touch-action:manipulation]">
          {t('sessions:switch.cancel')}
        </button>
      </div>
    </Sheet>
  )
}
