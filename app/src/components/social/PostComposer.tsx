import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Sheet } from '@/components/ui/Sheet'
import { Textarea } from '@/components/ui/Textarea'
import { DANGER_SMALL, PRIMARY, QUIET_SMALL } from '@/components/soft/soft'
import { MediaPicker } from '@/features/train/session/media/SessionMediaPicker'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { POST_LIMITS, type MediaUpload, type SessionMedia } from '@/hooks/useSessions'
import { deleteDraftWhileUnloading, deletePost, removePostMedia, uploadPostMedia, useCreatePost, usePublishPost } from '@/hooks/useSocial'

/**
 * "Nytt inlägg" (spec 2026-11-26 social §8.3) — a post without a session: the text, the same media
 * picker as the finish sheet (library / Ta bild / Filma, the browser converts) and Dela. It needs
 * text or at least one image/video.
 *
 * The first image or video creates the post as an unshared DRAFT on the server, so each file can
 * upload (and convert) one by one while the person writes; Dela shares the draft with its text.
 * Text only: Dela writes the post in one call. Closing with something written or added asks
 * ("Släng inlägget?") — the question is scrolled into view and holds the focus, and only its
 * "Släng" throws the post away: another tap on ×, the scrim or Escape keeps the question up.
 *
 * Throwing it away deletes the draft and its files — also when the first file is still on its way:
 * the delete waits for the draft to exist and for every upload already sent to settle, and nothing
 * new is uploaded (or created) once the composer is gone, so no draft is left behind.
 *
 * Leaving the whole page is guarded too: with something written or added, a reload or closing the
 * tab gets the browser's own "leave the page?" question (`beforeunload` — a page cannot show its
 * own text there), and when the page does go (`pagehide`) the draft is deleted with a `keepalive`
 * request that outlives the document. Only a draft whose create had not answered yet can still be
 * left behind; the server's `sweepStaleDrafts` takes those.
 */
export function PostComposer({ onClose, onShared }: { onClose: () => void; onShared?: () => void }) {
  const { t } = useTranslation(['social', 'common'])
  const create = useCreatePost()
  const publish = usePublishPost()
  const [text, setText] = useState('')
  const [media, setMedia] = useState<SessionMedia[]>([])
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sharing, setSharing] = useState(false)
  const draft = useRef<Promise<string> | null>(null)
  const draftId = useRef<string | null>(null)
  const shared = useRef(false)
  // Set when the composer goes away unshared: from then on nothing is created or uploaded.
  const discarded = useRef(false)
  // The uploads on their way to the draft — the discard waits for them before it deletes.
  const inFlight = useRef(new Set<Promise<unknown>>())
  // Mirrors for the page-unload handlers, which are registered once.
  const sharingNow = useRef(false)
  const unloaded = useRef(false)
  const close = useRef(onClose)
  close.current = onClose
  const question = useRef<HTMLDivElement>(null)
  const keepWriting = useRef<HTMLButtonElement>(null)

  const ensureDraft = useCallback((): Promise<string> => {
    draft.current ??= create.mutateAsync({ draft: true }).then((p) => { draftId.current = p.id; return p.id })
    // a failed create may be tried again with the next file
    draft.current.catch(() => { draft.current = null })
    return draft.current
  }, [create])

  const upload = useCallback(async (p: MediaUpload) => {
    if (discarded.current) throw new Error('post_discarded')
    const sent = ensureDraft().then((postId) => {
      if (discarded.current) throw new Error('post_discarded')
      return uploadPostMedia(postId, p)
    })
    inFlight.current.add(sent)
    try {
      const m = await sent
      setMedia((list) => [...list, m])
      return m
    } finally {
      inFlight.current.delete(sent)
    }
  }, [ensureDraft])

  const remove = useCallback(async (mediaId: string) => {
    if (!draftId.current) return
    await removePostMedia(draftId.current, mediaId)
    setMedia((list) => list.filter((m) => m.id !== mediaId))
  }, [])

  // Closing unshared (Släng, or leaving the page) throws the draft away: wait for the draft (its
  // create may still be running) and for the uploads already sent, then delete it with its files.
  // The setup re-opens the composer: in dev, StrictMode cleans every effect up once right after
  // mounting (nothing is created yet then, so that cleanup deletes nothing) and sets it up again.
  useEffect(() => {
    discarded.current = false
    return () => {
      if (shared.current) return
      discarded.current = true
      const pending = draft.current
      if (!pending) return
      const uploads = [...inFlight.current]
      void pending
        .then(async (postId) => { await Promise.allSettled(uploads); await deletePost(postId) })
        .catch(() => undefined)
    }
  }, [])

  // The page itself goes away (a reload, the tab closed, a back button out of the app): React never
  // unmounts, so the cleanup above never runs — delete the draft with a request that outlives the
  // page. Not while Dela is on its way (it may land). Restored from the back/forward cache, the
  // composer shows a draft that is gone: close it.
  useEffect(() => {
    const onHide = () => {
      const id = draftId.current
      if (shared.current || sharingNow.current || !id) return
      discarded.current = true
      unloaded.current = true
      draft.current = null
      draftId.current = null
      deleteDraftWhileUnloading(id)
    }
    const onShow = (e: PageTransitionEvent) => { if (e.persisted && unloaded.current) close.current() }
    window.addEventListener('pagehide', onHide)
    window.addEventListener('pageshow', onShow)
    return () => {
      window.removeEventListener('pagehide', onHide)
      window.removeEventListener('pageshow', onShow)
    }
  }, [])

  // The question appears at the bottom of a sheet that may be taller than the screen (four images,
  // the keyboard up): bring it into view and give the focus to the safe answer.
  useEffect(() => {
    if (!confirming) return
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    question.current?.scrollIntoView?.({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' })
    keepWriting.current?.focus({ preventScroll: true })
  }, [confirming])

  const description = text.trim() === '' ? null : text.trim()
  const hasContent = description !== null || media.length > 0
  const unsaved = hasContent || busy

  // With something written or added, a reload or closing the tab asks first (the browser's own
  // question — the same moment × / the scrim / Escape ask "Släng inlägget?").
  useEffect(() => {
    if (!unsaved) return
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = '' // older browsers need it set to show the question
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [unsaved])

  const share = (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (busy) return setError(t('social:composer.waiting'))
    if (!hasContent) return setError(t('social:composer.needsContent'))
    setSharing(true)
    sharingNow.current = true
    const done = {
      onSuccess: () => { shared.current = true; sharingNow.current = false; onShared?.(); onClose() },
      onError: (err: unknown) => {
        setSharing(false)
        sharingNow.current = false
        setError(err instanceof ApiError && err.code === 'post_needs_content' ? t('social:composer.needsContent') : apiErrorText(err))
      },
    }
    if (draftId.current) publish.mutate({ postId: draftId.current, description }, done)
    else create.mutate({ description }, done)
  }

  // With something written or added, a close attempt only asks — and while the question is up,
  // another one (×, scrim, Escape, the grab line) brings it back into view instead of discarding.
  const requestClose = useCallback(() => {
    if (!unsaved) return onClose()
    if (!confirming) return setConfirming(true)
    question.current?.scrollIntoView?.({ block: 'nearest' })
    keepWriting.current?.focus({ preventScroll: true })
  }, [unsaved, confirming, onClose])

  return (
    <Sheet label={t('social:composer.title')} closeLabel={t('common:actions.close')} onClose={requestClose}>
      <form onSubmit={share} className="space-y-5 pt-4 pb-2" data-testid="post-composer" noValidate>
        <div>
          <label htmlFor="new-post-text" className="mb-2 block text-[0.95rem] font-medium text-ink">{t('social:composer.label')}</label>
          <Textarea
            id="new-post-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={POST_LIMITS.descriptionMax}
            rows={4} placeholder={t('social:composer.placeholder')} className="!resize-none"
          />
          <p className="mt-1 text-[0.82rem] text-faint">{t('social:composer.hint')}</p>
        </div>
        <div>
          <p className="mb-2 text-[0.95rem] font-medium text-ink">{t('social:composer.media')}</p>
          <MediaPicker media={media} upload={upload} remove={remove} onBusyChange={setBusy} />
        </div>
        {confirming ? (
          <div ref={question} role="alert" className="scroll-mb-6 rounded-control border border-line p-4" data-testid="composer-discard">
            <p className="text-[0.95rem] text-ink">{t('social:composer.discardQuestion')}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className={DANGER_SMALL} onClick={onClose}>{t('social:composer.discard')}</button>
              <button ref={keepWriting} type="button" className={QUIET_SMALL} onClick={() => setConfirming(false)}>{t('social:composer.keepWriting')}</button>
            </div>
          </div>
        ) : null}
        {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
        <button type="submit" className={PRIMARY} disabled={sharing || busy || !hasContent} data-testid="composer-share">
          {sharing ? t('social:composer.sharing') : t('social:composer.share')}
        </button>
      </form>
    </Sheet>
  )
}
