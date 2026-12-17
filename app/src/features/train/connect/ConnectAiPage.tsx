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
 * The "how to connect" film (Erik 2026-12-17): ~1 min, 1080×1920, English captions, served as a
 * static file from `app/public/video/`. The cover in front of it is code, not a picture, so its
 * words follow the app's language; the film itself loads only after a tap on the cover.
 */
export const HOW_TO_VIDEO_URL = '/video/connect-claude.mp4'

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

      <HowToVideo />
    </>
  )
}

/**
 * "Så här gör du": ONE 9:16 frame, the film's own shape, from first look to playing — never a
 * box that changes size, never a black bar. Before the tap the frame shows a cover drawn in code
 * after the film's opening (the wordmark, the title with the name in green) and one green play
 * disc, so its words follow the chosen language; the tap starts the film in the same frame, with
 * its controls. The file is not fetched before that tap. The frame is as wide as the column, at
 * most 420px, and never taller than 80% of the screen (the width follows the height cap).
 */
function HowToVideo() {
  const { t } = useTranslation('api')
  const video = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  function play() {
    setPlaying(true)
    void video.current?.play().catch(() => undefined)
  }
  return (
    <section className="mt-8 border-t border-line-soft pt-6" aria-labelledby="connect-howto-title" data-testid="connect-howto">
      <h2 id="connect-howto-title" className="mb-4 font-display text-[1.2rem] text-ink">{t('connect.howTo')}</h2>
      <div className="relative mx-auto aspect-[9/16] w-full max-w-[min(420px,calc(80svh*9/16))] overflow-hidden rounded-card bg-paper shadow-card" data-testid="connect-howto-frame">
        <video ref={video} src={HOW_TO_VIDEO_URL} controls={playing} preload="none" playsInline data-testid="connect-howto-video"
          className="absolute inset-0 h-full w-full object-cover" />
        {playing ? null : (
          <button type="button" onClick={play} aria-label={t('connect.videoPlay')} data-testid="connect-howto-play"
            className="group absolute inset-0 flex flex-col items-center bg-paper px-6 pt-[14%] text-center [touch-action:manipulation]">
            <span aria-hidden className="flex items-center gap-2 font-display text-[1rem] font-bold text-ink">
              <span className="flex h-6 w-6 items-center justify-center rounded-[3px] bg-accent text-[0.8rem] text-paper">S</span>
              Finsk Sisu
            </span>
            <span className="mt-[14%] font-mono text-[0.72rem] uppercase tracking-[0.14em] text-muted">{t('connect.videoMeta')}</span>
            <span className="mt-3 font-display text-[clamp(1.5rem,1.25rem+1vw,1.9rem)] font-semibold leading-[1.1] tracking-[-0.02em] text-ink">
              {t('connect.videoTitle')} <em className="not-italic text-accent">{t('connect.videoTitleEm')}</em>
            </span>
            <span aria-hidden className="absolute left-1/2 top-[58%] flex h-[76px] w-[76px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-accent text-paper shadow-card transition-transform duration-150 group-hover:scale-105 group-active:scale-95">
              <svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor" className="ml-1"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z" /></svg>
            </span>
          </button>
        )}
      </div>
    </section>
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
