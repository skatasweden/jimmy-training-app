import { useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { Sheet } from '@/components/ui/Sheet'
import { ApiError } from '@/lib/api-client'
import { useOrgHref } from '@/lib/org-href'
import { useEndSession, useSession, type Session } from '@/hooks/useSessions'
import { useContentName } from '@/hooks/useContentName'
import { DANGER_SMALL, QUIET_SMALL } from '@/components/soft/soft'

/**
 * THE way every "start" button opens a session (Idag, the bonus list, the program page, Favoriter,
 * Rätta in Historik). It runs the start; when the server answers 409 session_in_progress it asks
 * — never an error (the owner's list §10 scenario 9) — "Fortsätt, spara eller släng?":
 *
 *   Fortsätt → the session that is running opens; nothing new starts.
 *   Spara    → that session is completed with what is logged (dated by its sets when it stood
 *              open — server/session/times.ts), then the new one starts.
 *   Släng    → asked once more, then that session is thrown away (abandoned + deleted,
 *              restorable from history), then the new one starts.
 *   Avbryt   → nothing happens.
 *
 * Spara and Släng are existing server transitions (complete / discard, `useEndSession`) followed
 * by the same start again — no second engine. On success it opens the training page.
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
      onResume={() => { setConflict(null); navigate(href(`/train/session/${conflict.openId}`)) }}
      onCancel={close}
    />
  ) : null

  return { begin, busy, sheet }
}

function SwitchSessionSheet({ orgId, sessionId, onEnded, onFailed, onResume, onCancel }: {
  orgId: string; sessionId: string; onEnded: () => void; onFailed: (err: unknown) => void; onResume: () => void; onCancel: () => void
}) {
  const names = useContentName()
  const { t, i18n } = useTranslation(['sessions', 'common'])
  const open = useSession(orgId, sessionId)
  const end = useEndSession(orgId)
  const [busy, setBusy] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  async function choose(how: 'finish' | 'discard') {
    setBusy(true)
    try {
      await end.mutateAsync({ sessionId, how })
      onEnded()
    } catch (err) {
      setBusy(false)
      onFailed(err)
    }
  }

  const choice = (key: 'resume' | 'finish' | 'discard', onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      data-testid={`switch-${key}`}
      className="flex min-h-[64px] w-full flex-col items-center justify-center rounded-full bg-paper-2 px-5 py-2 text-ink active:bg-paper-3 disabled:opacity-50 [touch-action:manipulation]"
    >
      <span className="text-[1rem] font-semibold">{t(`sessions:switch.${key}`)}</span>
      <span className="text-[0.8rem] text-muted">{t(`sessions:switch.${key}Hint`)}</span>
    </button>
  )
  const started = open.data?.started_at
    ? new Intl.DateTimeFormat(i18n.language, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(open.data.started_at))
    : null

  return (
    <Sheet label={t('sessions:switch.title')} closeLabel={t('common:actions.close')} onClose={onCancel}>
      {open.data?.workout?.name ? <p className="mt-1 truncate text-[0.95rem] text-muted">{names.workout(open.data.workout)}</p> : null}
      {started ? <p className="text-[0.85rem] text-muted" data-testid="switch-started">{t('sessions:switch.startedAt', { date: started })}</p> : null}
      <p className="mt-3 text-[0.95rem] font-medium text-ink">{t('sessions:switch.question')}</p>
      <div className="mt-3 flex flex-col gap-3">
        {choice('resume', onResume)}
        {choice('finish', () => void choose('finish'))}
        {!confirmDiscard ? choice('discard', () => setConfirmDiscard(true)) : (
          <div className="rounded-control bg-danger/10 p-4" data-testid="switch-discard-confirm">
            <p className="text-[0.95rem] text-ink">{t('sessions:player.discardConfirm')}</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setConfirmDiscard(false)} className={QUIET_SMALL}>{t('common:actions.cancel')}</button>
              <button type="button" onClick={() => void choose('discard')} disabled={busy} className={DANGER_SMALL}>{t('sessions:player.discardYes')}</button>
            </div>
          </div>
        )}
        <button type="button" onClick={onCancel} disabled={busy} className="min-h-[48px] w-full text-[0.95rem] font-medium text-muted [touch-action:manipulation]">
          {t('sessions:switch.cancel')}
        </button>
      </div>
    </Sheet>
  )
}
