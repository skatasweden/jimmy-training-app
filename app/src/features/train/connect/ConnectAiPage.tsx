import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { copyToClipboard } from '@/lib/clipboard'
import { connectorUrl } from '@/lib/connector'
import { apiErrorText } from '@/lib/api-errors'
import { useConnectLinks, useCreateConnectLink, useDeleteConnectLink, type ConnectLink } from '@/hooks/useApiKeys'
import { ACCEPT_SMALL, CARD, DANGER_SMALL, PRIMARY, QUIET_SMALL } from '@/components/soft/soft'

/** How long a freshly made link stays readable before it hides behind the dots. */
export const SHOW_NEW_LINK_MS = 6000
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
 * the phone and the sidebar footer on the computer. Since 2026-12-17 one link per AI (Erik: "man
 * måste kunna se alla AI man har skapat"): every link is a soft card — its name, the hidden link,
 * "Kopiera länk" and "Radera" (asks once) — and under them "Ny koppling": an optional name and
 * "Skapa länk". Nearly no text; never the words API, MCP, token or key on the page. Everything is
 * decided by the server (`/api/api-keys/:orgId/connect-links`).
 */
export function ConnectAiPage() {
  const { t } = useTranslation(['api', 'common'])
  const { orgId } = useActiveOrg()
  const links = useConnectLinks(orgId)
  const create = useCreateConnectLink(orgId)
  const [name, setName] = useState('')
  const [fresh, setFresh] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const timers = useRef<number[]>([])
  useEffect(() => () => timers.current.forEach((id) => window.clearTimeout(id)), [])

  async function make() {
    setError(null)
    try {
      const link = await create.mutateAsync(name)
      setName('')
      setFresh(link.record.id)
      timers.current.push(window.setTimeout(() => setFresh(null), SHOW_NEW_LINK_MS))
    } catch (err) { setError(apiErrorText(err)) }
  }

  const list = links.data ?? []
  return (
    <>
      <h1 className="text-[clamp(2rem,1.5rem+2vw,2.6rem)] mt-4 mb-6">{t('api:connect.title')}</h1>
      {links.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {links.isError ? <p className="text-[0.9rem] text-danger">{apiErrorText(links.error)}</p> : null}

      {list.length > 0 ? (
        <ul className="m-0 mb-8 list-none space-y-3 p-0" data-testid="connect-links">
          {list.map((l) => <LinkCard key={l.record.id} orgId={orgId} link={l} shown={fresh === l.record.id} />)}
        </ul>
      ) : null}

      {links.isSuccess ? (
        <section className={`${CARD} p-5`} aria-labelledby="connect-new" data-testid="connect-new">
          <h2 id="connect-new" className="mb-3 font-display text-[1.2rem] text-ink">{list.length > 0 ? t('api:connect.newTitle') : t('api:connect.firstTitle')}</h2>
          <label htmlFor="connect-name" className="mb-2 block text-[0.9rem] text-muted">{t('api:connect.nameLabel')}</label>
          <input id="connect-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder={t('api:connect.namePlaceholder')} autoComplete="off"
            className="mb-4 block min-h-[48px] w-full rounded-control bg-paper px-4 font-body text-[16px] text-ink outline-none placeholder:text-faint focus-visible:ring-2 focus-visible:ring-ink/20" />
          <button type="button" className={PRIMARY} onClick={() => void make()} disabled={create.isPending} data-testid="connect-create">
            {t('api:connect.create')}
          </button>
        </section>
      ) : null}

      {list.length > 0 ? <p className="mt-4 text-[0.9rem] leading-[1.5] text-muted">{t('api:connect.warning')}</p> : null}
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

/** One AI's link: its name, the link behind dots (readable for a moment right after it was made), Kopiera länk, Radera (asks once). */
function LinkCard({ orgId, link, shown }: { orgId: string; link: ConnectLink; shown: boolean }) {
  const { t, i18n } = useTranslation(['api', 'common'])
  const remove = useDeleteConnectLink(orgId)
  const [copied, setCopied] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const timer = useRef<number | null>(null)
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current) }, [])
  const url = connectorUrl(link.key)
  const made = link.record.created_at ? new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(link.record.created_at)) : null

  async function copy() {
    setError(null)
    if (await copyToClipboard(url)) {
      setCopied(true)
      timer.current = window.setTimeout(() => setCopied(false), COPIED_MS)
    } else setError(t('api:connect.copyFailed'))
  }
  async function drop() {
    setError(null)
    try { await remove.mutateAsync(link.record.id) } catch (err) { setError(apiErrorText(err)); setConfirm(false) }
  }

  return (
    <li className={`${CARD} p-5 animate-fade-up`} data-testid="connect-card">
      <p className="font-display text-[1.2rem] leading-[1.2] text-ink">{link.record.label}</p>
      {made ? <p className="mt-0.5 text-[0.85rem] text-muted">{t('api:connect.made', { date: made })}</p> : null}
      <p
        data-testid="connect-link"
        aria-label={shown ? undefined : t('api:connect.hidden')}
        className={`mt-3 flex min-h-[52px] items-center rounded-control bg-paper px-4 py-3 font-mono text-ink ${shown ? 'break-all text-[0.8rem] leading-[1.45]' : 'text-[1.1rem] tracking-[0.12em]'}`}
      >
        {shown ? url : DOTS}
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
        <div className="mt-3 flex gap-2">
          <button type="button" className={`${ACCEPT_SMALL} min-w-0 flex-1`} onClick={() => void copy()} data-testid="connect-copy" aria-live="polite">
            {copied ? t('api:connect.copied') : t('api:connect.copy')}
          </button>
          <button type="button" className={QUIET_SMALL} onClick={() => setConfirm(true)} data-testid="connect-delete">{t('api:connect.delete')}</button>
        </div>
      )}
      {error ? <p role="alert" className="mt-2 text-[0.85rem] text-danger">{error}</p> : null}
    </li>
  )
}
