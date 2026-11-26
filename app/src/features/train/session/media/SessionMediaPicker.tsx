import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { compressImage } from '@/lib/image-compress'
import { MEDIA_LIMITS } from '@/lib/media'
import { prepareVideo, VideoError } from '@/lib/video-convert'
import { POST_LIMITS, useAddSessionMedia, useRemoveSessionMedia, type MediaUpload, type Session, type SessionMedia } from '@/hooks/useSessions'
import { QUIET_TIGHT } from '@/components/soft/soft'
import { CameraIcon, CloseIcon, ImageIcon, PlayIcon, VideoIcon } from '../icons'
import { MediaViewer } from './MediaViewer'

type Phase = 'preparing' | 'converting' | 'uploading'
interface Pending { key: string; kind: 'image' | 'video'; phase: Phase; progress: number; preview: string | null }

/**
 * The history record (still "The phone, 2026-11-22": 3px corners, hairlines) uses the plain look;
 * the finish sheet and the exercise sheet the soft pills. Same row either way: three equal buttons,
 * icon + word at every width. Three across 320px are 88px each, so below 360px the row tightens
 * (16px icon, smaller gap, padding and text) instead of dropping the icons.
 */
const PLAIN_TIGHT = 'inline-flex min-h-[48px] min-w-0 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded border border-line bg-transparent px-2 font-body text-[0.9rem] font-medium text-ink transition-colors duration-[250ms] hover:border-ink disabled:cursor-not-allowed disabled:opacity-50 [touch-action:manipulation]'
const NARROW = 'max-[359px]:gap-1 max-[359px]:px-1.5 max-[359px]:text-[0.8rem]'
const ICON = 'shrink-0 max-[359px]:h-4 max-[359px]:w-4'
/**
 * "Ta bild" and "Filma" open the camera only on a phone or tablet: a computer ignores `capture` and
 * shows the same file dialog as "Lägg till". With a mouse (hover + fine pointer) they are hidden.
 */
const CAMERA_ONLY = '[@media(hover:hover)_and_(pointer:fine)]:hidden'
/** …and "Lägg till", alone then, is a button of its own width instead of the whole row. */
const LIBRARY_MOUSE = '[@media(hover:hover)_and_(pointer:fine)]:flex-none [@media(hover:hover)_and_(pointer:fine)]:px-5'
/** How long a removed image or video can be brought back before it is really deleted. */
export const UNDO_MS = 5000

function kindOf(file: File): 'image' | 'video' | null {
  if (file.type.startsWith('video/')) return 'video'
  if (file.type.startsWith('image/')) return 'image'
  if (/\.(mp4|mov|m4v|webm)$/i.test(file.name)) return 'video'
  if (/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) return 'image'
  return null
}

/**
 * The images and videos of a session (spec 2026-11-26 social §5.4): the picker on the session's
 * post. Used by the finish sheet (the whole session), the exercise sheet during a session
 * (`exerciseId` — what is added lands on that exercise, and only its media show) and the history
 * record.
 */
export function SessionMediaPicker({ orgId, session: s, exerciseId = null, onBusyChange, look = 'soft' }: {
  orgId: string
  session: Session
  exerciseId?: string | null
  onBusyChange?: (busy: boolean) => void
  look?: 'soft' | 'plain'
}) {
  const add = useAddSessionMedia(orgId, s.id)
  const remove = useRemoveSessionMedia(orgId, s.id)
  return (
    <MediaPicker
      media={s.media} exerciseId={exerciseId} onBusyChange={onBusyChange} look={look}
      upload={add.mutateAsync} remove={remove.mutateAsync}
    />
  )
}

/**
 * The images and videos of a post, and the three ways to add one (spec 2026-11-26 social §5.4,
 * §8.3): "Lägg till" (the library — several at once), "Ta bild" and "Filma" (the camera — shown
 * only where there is one to open: not with a mouse, see CAMERA_ONLY). The
 * session picker above and the free-post composer (components/social/PostComposer) both use it;
 * they say where a file goes (`upload`) and how one is taken away (`remove`).
 *
 * Every file is uploaded as soon as it is picked, one after another: an image is made ≤ 1600 px
 * JPEG first, a video is converted to 720p mp4 (lib/video-convert.ts) with its poster frame. The
 * strip shows the progress of each; `onBusyChange` tells the parent while anything is on its way
 * (the finish sheet waits before completing, the composer before sharing). `media` is the whole
 * post's list (the room left counts all of it); `exerciseId` shows and adds only that exercise's.
 *
 * The × takes an item away behind a few seconds of "Ångra" before `remove` is called — unless the
 * parent only stages removals itself (the edit sheet of a free post applies them on Spara, so
 * closing it without saving is the undo): `undo={false}` calls `remove` at once.
 */
export function MediaPicker({ media, exerciseId = null, upload, remove, onBusyChange, look = 'soft', undo = true }: {
  media: SessionMedia[]
  exerciseId?: string | null
  upload: (p: MediaUpload) => Promise<SessionMedia>
  remove: (mediaId: string) => Promise<unknown>
  onBusyChange?: (busy: boolean) => void
  look?: 'soft' | 'plain'
  undo?: boolean
}) {
  const { t } = useTranslation(['sessions', 'common'])
  const [pending, setPending] = useState<Pending[]>([])
  const [error, setError] = useState<string | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const library = useRef<HTMLInputElement>(null)
  const photo = useRef<HTMLInputElement>(null)
  const film = useRef<HTMLInputElement>(null)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  // A removal waits UNDO_MS behind an "Ångra" before the DELETE is sent (the X is small and a lost
  // video would have to be converted and uploaded again). One at a time: a second X sends the first.
  const [removing, setRemoving] = useState<SessionMedia | null>(null)
  const [viewing, setViewing] = useState<number | null>(null)
  const removingRef = useRef<SessionMedia | null>(null)
  const undoTimer = useRef<number | null>(null)
  const removeRef = useRef(remove)
  removeRef.current = remove

  const busy = pending.length > 0
  useEffect(() => { onBusyChange?.(busy) }, [busy, onBusyChange])

  const shown = (exerciseId ? media.filter((m) => m.exercise_id === exerciseId) : media).filter((m) => m.id !== removing?.id)
  const room = POST_LIMITS.mediaMax - media.length - pending.length

  const patch = (key: string, p: Partial<Pending>) => { if (mounted.current) setPending((list) => list.map((x) => (x.key === key ? { ...x, ...p } : x))) }

  async function handle(file: File, item: Pending) {
    let posterPreview: string | null = null
    try {
      if (item.kind === 'image') {
        const blob = await compressImage(file)
        if (blob.size > MEDIA_LIMITS.image) throw new ApiError(413, 'payload_too_large')
        patch(item.key, { phase: 'uploading', progress: 0 })
        await upload({ kind: 'image', file: blob, exerciseId, onProgress: (f) => patch(item.key, { progress: f }) })
      } else {
        patch(item.key, { phase: 'converting', progress: 0 })
        const prepared = await prepareVideo(file, (f) => patch(item.key, { progress: f }))
        if (prepared.poster && mounted.current && typeof URL.createObjectURL === 'function') {
          posterPreview = URL.createObjectURL(prepared.poster)
          patch(item.key, { preview: posterPreview })
        }
        patch(item.key, { phase: 'uploading', progress: 0 })
        await upload({ kind: 'video', file: prepared.video, poster: prepared.poster, exerciseId, onProgress: (f) => patch(item.key, { progress: f }) })
      }
    } catch (err) {
      if (!mounted.current) return
      if (err instanceof VideoError) setError(t(`sessions:media.errors.${err.code === 'too_long' ? 'tooLong' : 'tooBig'}`))
      else if (err instanceof ApiError && err.code === 'unsupported_media_type') setError(t('sessions:media.errors.unsupported'))
      else if (err instanceof ApiError && err.code === 'payload_too_large') setError(t('sessions:media.errors.tooBig'))
      else if (err instanceof ApiError && err.code === 'media_limit_reached') setError(t('sessions:media.errors.limit'))
      else if (err instanceof ApiError) setError(t('sessions:media.errors.generic'))
      else setError(apiErrorText(err))
    } finally {
      for (const url of [item.preview, posterPreview]) if (url) URL.revokeObjectURL(url)
      if (mounted.current) setPending((list) => list.filter((x) => x.key !== item.key))
    }
  }

  function onPick(files: FileList | null, input: HTMLInputElement | null) {
    const list = Array.from(files ?? [])
    if (input) input.value = ''
    if (list.length === 0) return
    setError(null)
    const take = list.slice(0, Math.max(0, room))
    if (take.length < list.length) setError(t('sessions:media.errors.limit'))
    for (const file of take) {
      const kind = kindOf(file)
      if (!kind) { setError(t('sessions:media.errors.unsupported')); continue }
      const item: Pending = {
        key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        kind,
        phase: 'preparing',
        progress: 0,
        preview: kind === 'image' && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null,
      }
      setPending((p) => [...p, item])
      queue.current = queue.current.then(() => handle(file, item))
    }
  }

  const commitRemoval = useCallback(() => {
    const m = removingRef.current
    if (undoTimer.current !== null) window.clearTimeout(undoTimer.current)
    undoTimer.current = null
    removingRef.current = null
    if (!m) return
    if (mounted.current) setRemoving(null)
    removeRef.current(m.id).catch((err: unknown) => {
      if (!mounted.current) return
      // a shared free post without text keeps its last image/video (the server says no)
      setError(err instanceof ApiError && err.code === 'post_needs_content' ? t('sessions:media.errors.needsContent') : apiErrorText(err))
    })
  }, [t])

  // Closing the sheet (or leaving the page) does not bring the item back: the removal is sent then.
  useEffect(() => () => commitRemoval(), [commitRemoval])

  function onRemove(m: SessionMedia) {
    setError(null)
    commitRemoval()
    removingRef.current = m
    if (!undo) return commitRemoval()
    setRemoving(m)
    undoTimer.current = window.setTimeout(commitRemoval, UNDO_MS)
  }

  function onUndo() {
    if (undoTimer.current !== null) window.clearTimeout(undoTimer.current)
    undoTimer.current = null
    removingRef.current = null
    setRemoving(null)
  }

  const button = look === 'plain' ? PLAIN_TIGHT : QUIET_TIGHT
  // What a tile on its way says: the step on one line, the percent on its own line under it (an
  // 84px tile has no room for both on one line at 320px).
  const label = (p: Pending): { text: string; percent: string | null } => {
    const percent = Math.round(p.progress * 100)
    // Demuxing and setting up the decoder take a few seconds at 0 % — say so instead of "0 %".
    if (p.phase === 'converting') return percent === 0 ? { text: t('sessions:media.convertingStart'), percent: null } : { text: t('sessions:media.converting'), percent: t('sessions:media.percent', { percent }) }
    if (p.phase === 'uploading') return { text: t('sessions:media.uploading'), percent: t('sessions:media.percent', { percent }) }
    return { text: t('sessions:media.preparing'), percent: null }
  }

  return (
    <div data-testid="media-picker">
      {shown.length > 0 || pending.length > 0 ? (
        <ul className="mb-3 flex list-none flex-wrap gap-3 p-0 pr-2 pt-2" aria-label={t('sessions:media.title')}>
          {shown.map((m, i) => (
            <li key={m.id} className="relative h-[84px] w-[84px] shrink-0" data-testid="media-thumb" data-kind={m.kind}>
              <button
                type="button" onClick={() => setViewing(i)} aria-label={t(m.kind === 'video' ? 'sessions:media.play' : 'sessions:media.viewer.openImage')}
                className="block h-full w-full cursor-zoom-in [touch-action:manipulation]"
              >
                <Thumb media={m} plain={look === 'plain'} />
              </button>
              <button
                type="button" onClick={() => onRemove(m)}
                aria-label={t(m.kind === 'video' ? 'sessions:media.removeVideo' : 'sessions:media.removeImage')}
                className="absolute -right-2 -top-2 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-ink text-paper shadow-card active:scale-95 [touch-action:manipulation]"
              >
                <CloseIcon size={16} />
              </button>
            </li>
          ))}
          {pending.map((p) => (
            <li key={p.key} className={`relative h-[84px] w-[84px] shrink-0 overflow-hidden bg-paper-3 ${look === 'plain' ? 'rounded' : 'rounded-control'}`} data-testid="media-pending" aria-live="polite">
              {p.preview ? <img src={p.preview} alt="" className="h-full w-full object-cover opacity-60" /> : null}
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-ink/35 px-1 text-center text-paper">
                <span className="text-[0.72rem] font-semibold leading-tight" data-testid="media-pending-label">
                  {label(p).text}
                  {label(p).percent !== null ? <span className="block whitespace-nowrap tabular-nums">{label(p).percent}</span> : null}
                </span>
                <span className="h-1 w-14 overflow-hidden rounded-full bg-paper/30">
                  {p.progress > 0
                    ? <span className="block h-full bg-paper transition-[width] duration-200" style={{ width: `${Math.round(p.progress * 100)}%` }} />
                    : <span className="block h-full w-full bg-paper/80 motion-safe:animate-pulse" data-testid="media-progress-start" />}
                </span>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="flex gap-2">
        <button type="button" disabled={room <= 0} onClick={() => library.current?.click()} className={`${button} ${NARROW} ${LIBRARY_MOUSE}`}>
          <ImageIcon size={20} className={ICON} /><span className="min-w-0 truncate">{t('sessions:media.add')}</span>
        </button>
        <button type="button" disabled={room <= 0} onClick={() => photo.current?.click()} className={`${button} ${NARROW} ${CAMERA_ONLY}`}>
          <CameraIcon size={20} className={ICON} /><span className="min-w-0 truncate">{t('sessions:media.takePhoto')}</span>
        </button>
        <button type="button" disabled={room <= 0} onClick={() => film.current?.click()} className={`${button} ${NARROW} ${CAMERA_ONLY}`}>
          <VideoIcon size={20} className={ICON} /><span className="min-w-0 truncate">{t('sessions:media.takeVideo')}</span>
        </button>
      </div>
      <input ref={library} type="file" accept="image/*,video/*" multiple className="sr-only" tabIndex={-1} aria-hidden="true" data-testid="media-input-library" onChange={(e) => onPick(e.target.files, e.target)} />
      <input ref={photo} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true" data-testid="media-input-photo" onChange={(e) => onPick(e.target.files, e.target)} />
      <input ref={film} type="file" accept="video/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true" data-testid="media-input-video" onChange={(e) => onPick(e.target.files, e.target)} />
      {removing ? (
        <div role="status" data-testid="media-undo" className={`mt-3 flex min-h-[48px] items-center justify-between gap-3 pl-3 pr-1 text-[0.9rem] ${look === 'plain' ? 'rounded border border-line' : 'rounded-control bg-paper-2'}`}>
          <span className="min-w-0 text-ink">{t(removing.kind === 'video' ? 'sessions:media.removedVideo' : 'sessions:media.removedImage')}</span>
          <button type="button" onClick={onUndo} className="min-h-[44px] shrink-0 px-3 font-semibold text-ink underline underline-offset-4 [touch-action:manipulation]">
            {t('sessions:media.undo')}
          </button>
        </div>
      ) : null}
      {room <= 0 && !busy ? <p className="mt-2 text-[0.85rem] text-muted">{t('sessions:media.full')}</p> : null}
      {error ? <p role="alert" className="mt-2 text-[0.9rem] text-danger">{error}</p> : null}
      {viewing !== null && shown.length > 0 ? <MediaViewer media={shown} start={viewing} onClose={() => setViewing(null)} /> : null}
    </div>
  )
}

/** One square thumbnail: the image, or the video's poster with a play mark. Paper while it loads (≤ 10, so no lazy loading). */
function Thumb({ media: m, plain }: { media: SessionMedia; plain: boolean }) {
  const src = m.kind === 'image' ? m.url : m.poster_url
  return (
    <div className={`relative h-full w-full overflow-hidden bg-paper-3 ${plain ? 'rounded' : 'rounded-control'}`}>
      {src ? <img src={src} alt="" className="h-full w-full object-cover" decoding="async" /> : null}
      {m.kind === 'video' ? (
        <span className="absolute bottom-1.5 left-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-ink/70 text-paper"><PlayIcon size={12} /></span>
      ) : null}
    </div>
  )
}
