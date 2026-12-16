import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { copyToClipboard } from '@/lib/clipboard'
import { connectorUrl } from '@/lib/connector'
import { apiErrorText } from '@/lib/api-errors'
import { useConnectLink, useCreateConnectLink, useDeleteConnectLink } from '@/hooks/useApiKeys'
import { DANGER_SMALL, PRIMARY, QUIET_SMALL } from '@/components/soft/soft'

/** How long a freshly made link stays readable before it hides behind the dots. */
export const SHOW_NEW_LINK_MS = 6000
/** How long the button says "Kopierad". */
export const COPIED_MS = 2000
/**
 * "Så här gör du" — a short animation (create, copy, paste into the AI app, done). Hidden until
 * the video exists (owner list 2026-12-16 §11: never an empty box). Set the URL to show it.
 */
export const HOW_TO_VIDEO_URL: string | null = null

/** Words under the big button: underlined, 44px target (DESIGN_SYSTEM "Soft cards" — Quiet actions). */
const LINK = 'min-h-[44px] whitespace-nowrap px-2 text-[0.95rem] text-muted underline decoration-line underline-offset-4 [touch-action:manipulation] disabled:opacity-50'
const DOTS = '••••••••••••'

type Confirm = null | 'renew' | 'delete'

/**
 * `/o/:orgId/train/connect` — "Koppla din AI" (owner list 2026-12-16 §11), from the Konto sheet on
 * the phone and the sidebar footer on the computer. Nearly no text: no link → one big "Skapa
 * länk"; a link → the hidden link, "Kopiera länk" (the whole ready-made address, any day),
 * "Skapa ny · Radera" (each asks once) and one warning line. Never the words API, MCP, token or
 * key on the page. Everything is decided by the server (`/api/api-keys/:orgId/connect-link`).
 */
export function ConnectAiPage() {
  const { t } = useTranslation(['api', 'common'])
  const { orgId } = useActiveOrg()
  const link = useConnectLink(orgId)
  const create = useCreateConnectLink(orgId)
  const remove = useDeleteConnectLink(orgId)
  const [shown, setShown] = useState(false)
  const [copied, setCopied] = useState(false)
  const [confirm, setConfirm] = useState<Confirm>(null)
  const [error, setError] = useState<string | null>(null)
  const timers = useRef<number[]>([])
  useEffect(() => () => timers.current.forEach((id) => window.clearTimeout(id)), [])
  const later = (fn: () => void, ms: number) => { timers.current.push(window.setTimeout(fn, ms)) }

  const url = link.data ? connectorUrl(link.data.key) : null
  const busy = create.isPending || remove.isPending

  async function make() {
    setError(null)
    setConfirm(null)
    try {
      await create.mutateAsync()
      setCopied(false)
      setShown(true)
      later(() => setShown(false), SHOW_NEW_LINK_MS)
    } catch (err) { setError(apiErrorText(err)) }
  }

  async function drop() {
    setError(null)
    setConfirm(null)
    try {
      await remove.mutateAsync()
      setShown(false)
    } catch (err) { setError(apiErrorText(err)) }
  }

  async function copy() {
    if (!url) return
    setError(null)
    if (await copyToClipboard(url)) {
      setCopied(true)
      later(() => setCopied(false), COPIED_MS)
    } else setError(t('api:connect.copyFailed'))
  }

  return (
    <>
      <h1 className="text-[clamp(2rem,1.5rem+2vw,2.6rem)] mt-4 mb-6">{t('api:connect.title')}</h1>
      {link.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {link.isError ? <p className="text-[0.9rem] text-danger">{apiErrorText(link.error)}</p> : null}

      {link.isSuccess && !url ? (
        <button type="button" className={PRIMARY} onClick={() => void make()} disabled={busy} data-testid="connect-create">
          {t('api:connect.create')}
        </button>
      ) : null}

      {url ? (
        <div className="animate-fade-up">
          <p
            data-testid="connect-link"
            aria-label={shown ? undefined : t('api:connect.hidden')}
            className={`mb-3 flex min-h-[56px] items-center rounded border border-line px-4 py-3 font-mono text-ink ${shown ? 'break-all text-[0.8rem] leading-[1.45]' : 'text-[1.1rem] tracking-[0.12em]'}`}
          >
            {shown ? url : DOTS}
          </p>
          <button type="button" className={PRIMARY} onClick={() => void copy()} disabled={busy} data-testid="connect-copy" aria-live="polite">
            {copied ? t('api:connect.copied') : t('api:connect.copy')}
          </button>

          {confirm ? (
            <div className="mt-3 animate-rise rounded border border-line px-4 py-3" role="group" data-testid="connect-confirm">
              <p className="text-[0.95rem] leading-[1.45] text-ink">{confirm === 'renew' ? t('api:connect.confirmRenew') : t('api:connect.confirmDelete')}</p>
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                <button type="button" className={QUIET_SMALL} onClick={() => setConfirm(null)}>{t('common:actions.cancel')}</button>
                {confirm === 'renew' ? (
                  <button type="button" className={QUIET_SMALL} onClick={() => void make()} disabled={busy} data-testid="connect-yes">{t('api:connect.yesRenew')}</button>
                ) : (
                  <button type="button" className={DANGER_SMALL} onClick={() => void drop()} disabled={busy} data-testid="connect-yes">{t('api:connect.yesDelete')}</button>
                )}
              </div>
            </div>
          ) : (
            <div className="mt-1 flex items-center justify-center">
              <button type="button" className={LINK} onClick={() => setConfirm('renew')} disabled={busy} data-testid="connect-renew">{t('api:connect.renew')}</button>
              <span aria-hidden="true" className="text-faint">·</span>
              <button type="button" className={LINK} onClick={() => setConfirm('delete')} disabled={busy} data-testid="connect-delete">{t('api:connect.delete')}</button>
            </div>
          )}

          <p className="mt-4 text-[0.9rem] leading-[1.5] text-muted">{t('api:connect.warning')}</p>
        </div>
      ) : null}

      {error ? <p role="alert" className="mt-3 text-[0.9rem] text-danger">{error}</p> : null}

      {HOW_TO_VIDEO_URL ? (
        <section className="mt-8 border-t border-line-soft pt-4" data-testid="connect-howto">
          <h2 className="mb-3 font-display text-[1.2rem] text-ink">{t('api:connect.howTo')}</h2>
          <video src={HOW_TO_VIDEO_URL} controls playsInline className="w-full rounded" />
        </section>
      ) : null}
    </>
  )
}
