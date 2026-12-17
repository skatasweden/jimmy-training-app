import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { copyToClipboard } from '@/lib/clipboard'
import { connectorUrl } from '@/lib/connector'
import { apiErrorText } from '@/lib/api-errors'
import { useConnectLinks, useCreateConnectLink, useDeleteConnectLink, type ConnectLink } from '@/hooks/useApiKeys'
import { ACCEPT_SMALL, CARD, DANGER_SMALL, PRIMARY, QUIET_SMALL } from '@/components/soft/soft'

/** How long the button says "Kopierad". */
export const COPIED_MS = 2000
/**
 * "Så här gör du" — a short animation (create, copy, paste into the AI app, done). Hidden until
 * the video exists (owner list 2026-12-16 §11: never an empty box). Set the URL to show it.
 */
export const HOW_TO_VIDEO_URL: string | null = null

const DOTS = '••••••••••••'

/**
 * `/o/:orgId/train/connect` — "Koppla din AI" (owner list 2026-12-16 §11), from the Konto sheet on
 * the phone and the sidebar footer on the computer. Erik 2026-12-17: "Det ska vara så jäkla
 * simpelt" — on top only "Ny koppling": one button, no name. The link it makes shows right there
 * with "Kopiera länk". Every earlier link waits behind one quiet "Tidigare kopplingar (n)" button:
 * each with its day, hidden link, Kopiera and Radera (asks once). Never the words API, MCP, token
 * or key on the page. Everything is decided by the server (`/api/api-keys/:orgId/connect-links`).
 */
export function ConnectAiPage() {
  const { t } = useTranslation(['api', 'common'])
  const { orgId } = useActiveOrg()
  const links = useConnectLinks(orgId)
  const create = useCreateConnectLink(orgId)
  const [fresh, setFresh] = useState<ConnectLink | null>(null)
  const [showOld, setShowOld] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function make() {
    setError(null)
    try { setFresh(await create.mutateAsync(undefined)) } catch (err) { setError(apiErrorText(err)) }
  }

  const old = (links.data ?? []).filter((l) => l.record.id !== fresh?.record.id)
  return (
    <>
      <h1 className="text-[clamp(2rem,1.5rem+2vw,2.6rem)] mt-4 mb-6">{t('api:connect.title')}</h1>
      {links.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {links.isError ? <p className="text-[0.9rem] text-danger">{apiErrorText(links.error)}</p> : null}

      {links.isSuccess ? (
        <section className={`${CARD} p-5`} aria-labelledby="connect-new" data-testid="connect-new">
          <h2 id="connect-new" className="mb-4 font-display text-[1.2rem] text-ink">{t('api:connect.newTitle')}</h2>
          {fresh ? (
            <>
              <p data-testid="connect-fresh" className="mb-4 break-all rounded-control bg-paper px-4 py-3 font-mono text-[0.8rem] leading-[1.45] text-ink">{connectorUrl(fresh.key)}</p>
              <CopyButton url={connectorUrl(fresh.key)} big />
              <p className="mt-4 text-[0.9rem] leading-[1.5] text-muted">{t('api:connect.warning')}</p>
            </>
          ) : (
            <button type="button" className={PRIMARY} onClick={() => void make()} disabled={create.isPending} data-testid="connect-create">
              {t('api:connect.create')}
            </button>
          )}
          {error ? <p role="alert" className="mt-3 text-[0.9rem] text-danger">{error}</p> : null}
        </section>
      ) : null}

      {old.length > 0 ? (
        <div className="mt-6">
          <button type="button" aria-expanded={showOld} onClick={() => setShowOld((v) => !v)} data-testid="connect-old-toggle"
            className="min-h-[44px] px-1 font-body text-[0.95rem] text-muted underline decoration-line underline-offset-4 hover:text-ink">
            {t('api:connect.oldToggle', { count: old.length })}
          </button>
          {showOld ? (
            <ul className="m-0 mt-2 list-none space-y-3 p-0" data-testid="connect-links">
              {old.map((l) => <LinkCard key={l.record.id} orgId={orgId} link={l} />)}
            </ul>
          ) : null}
        </div>
      ) : null}

      {HOW_TO_VIDEO_URL ? (
        <section className="mt-8 border-t border-line-soft pt-4" data-testid="connect-howto">
          <h2 className="mb-3 font-display text-[1.2rem] text-ink">{t('api:connect.howTo')}</h2>
          <video src={HOW_TO_VIDEO_URL} controls playsInline className="w-full rounded" />
        </section>
      ) : null}
    </>
  )
}

/** "Kopiera länk" → "Kopierad" for a moment; the big one is the new link's, the small one an earlier link's. */
function CopyButton({ url, big = false }: { url: string; big?: boolean }) {
  const { t } = useTranslation('api')
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState(false)
  const timer = useRef<number | null>(null)
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current) }, [])
  async function copy() {
    setFailed(false)
    if (await copyToClipboard(url)) {
      setCopied(true)
      timer.current = window.setTimeout(() => setCopied(false), COPIED_MS)
    } else setFailed(true)
  }
  return (
    <>
      <button type="button" className={big ? PRIMARY : `${ACCEPT_SMALL} min-w-0 flex-1`} onClick={() => void copy()} data-testid="connect-copy" aria-live="polite">
        {copied ? t('connect.copied') : t('connect.copy')}
      </button>
      {failed ? <p role="alert" className="mt-2 basis-full text-[0.85rem] text-danger">{t('connect.copyFailed')}</p> : null}
    </>
  )
}

/** One earlier link: the day it was made, the link behind dots, Kopiera länk, Radera (asks once). */
function LinkCard({ orgId, link }: { orgId: string; link: ConnectLink }) {
  const { t, i18n } = useTranslation(['api', 'common'])
  const remove = useDeleteConnectLink(orgId)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const made = link.record.created_at ? new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(link.record.created_at)) : null

  async function drop() {
    setError(null)
    try { await remove.mutateAsync(link.record.id) } catch (err) { setError(apiErrorText(err)); setConfirm(false) }
  }

  return (
    <li className={`${CARD} p-5`} data-testid="connect-card">
      {made ? <p className="text-[0.9rem] text-muted">{t('api:connect.made', { date: made })}</p> : null}
      <p data-testid="connect-link" aria-label={t('api:connect.hidden')}
        className="mt-2 flex min-h-[48px] items-center rounded-control bg-paper px-4 font-mono text-[1.1rem] tracking-[0.12em] text-ink">
        {DOTS}
      </p>
      {confirm ? (
        <div className="mt-3 rounded-control bg-paper p-4" role="group" data-testid="connect-confirm">
          <p className="text-[0.95rem] leading-[1.45] text-ink">{t('api:connect.confirmDelete')}</p>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <button type="button" className={QUIET_SMALL} onClick={() => setConfirm(false)}>{t('common:actions.cancel')}</button>
            <button type="button" className={DANGER_SMALL} onClick={() => void drop()} disabled={remove.isPending} data-testid="connect-yes">{t('api:connect.yesDelete')}</button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <CopyButton url={connectorUrl(link.key)} />
          <button type="button" className={QUIET_SMALL} onClick={() => setConfirm(true)} data-testid="connect-delete">{t('api:connect.delete')}</button>
        </div>
      )}
      {error ? <p role="alert" className="mt-2 text-[0.85rem] text-danger">{error}</p> : null}
    </li>
  )
}
