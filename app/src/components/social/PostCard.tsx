import { useExerciseName } from '@/hooks/useExerciseName'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useQueryClient } from '@tanstack/react-query'
import { Avatar } from '@/components/social/Avatar'
import { CommentIcon, FlameIcon, MoreIcon, SendIcon } from '@/components/social/icons'
import { Sheet } from '@/components/ui/Sheet'
import { Textarea } from '@/components/ui/Textarea'
import { CARD, DANGER_SMALL, FACT, PRIMARY, QUIET_SMALL } from '@/components/soft/soft'
import { DOUBLE_TAP_MS, SessionMediaGallery } from '@/features/train/session/media/SessionMediaGallery'
import { MediaPicker } from '@/features/train/session/media/SessionMediaPicker'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { ApiError } from '@/lib/api-client'
import { formatTotal } from '@/lib/number'
import { timeAgo } from '@/lib/time-ago'
import { POST_LIMITS, useUpdatePost, type MediaUpload, type SessionMedia } from '@/hooks/useSessions'
import {
  COMMENT_MAX, deleteDraftWhileUnloading, deletePost, patchPost, postTime, removePostMedia, uploadPostMedia, useAddComment, useComments, useCreatePost,
  useDeleteComment, useDeletePost, useLikePost, useLikers, useUpdateFreePost, type Person, type Post,
} from '@/hooks/useSocial'
import { useContentName } from '@/hooks/useContentName'

/** "52 min", "1 h 12 min", "45 s" — how long a session took. */
export function spanText(seconds: number, t: TFunction): string {
  if (seconds < 60) return t('social:post.seconds', { n: seconds })
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return t('social:post.minutes', { n: minutes })
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m === 0 ? t('social:post.hours', { h }) : t('social:post.hoursMinutes', { h, m })
}

/**
 * One post in the feed (spec 2026-11-26 social §5.5, §8.3) — Instagram's shape in our world: who
 * and when on top, the workout's name, the images/videos edge to edge (swipe, dots), the
 * description, the numbers as chips (time · sets · kilos), then the heart and the comments. Never
 * the secret note (the server never sends it). A free post (no session) has no workout name and no
 * chips — it is not training. A double tap on the content (the media; the text of a post without
 * media) likes it, as on Instagram: it only ever likes, never takes a like back, and a flame pops up
 * over what was tapped. The like button is our own flame, the comments a note-bubble (gym icons,
 * not a social app's heart). Your own post has a ⋯: a session post changes its description; a
 * free post its text and images/videos, or is deleted (`onDeleted` — the post page goes back).
 */
export function PostCard({ post, initialComments = false, onCommentsClose, onDeleted }: {
  post: Post
  initialComments?: boolean
  /** Called when the comments sheet closes (the post page drops its `?comments=1`). */
  onCommentsClose?: () => void
  /** Called after the author deleted this (free) post. */
  onDeleted?: () => void
}) {
  const names = useContentName()
  const exName = useExerciseName()
  const { t, i18n } = useTranslation(['social', 'common'])
  const href = useOrgHref()
  const [sheet, setSheet] = useState<'comments' | 'likers' | 'edit' | null>(initialComments ? 'comments' : null)
  const close = useCallback(() => setSheet(null), [])
  const closeComments = useCallback(() => { setSheet(null); onCommentsClose?.() }, [onCommentsClose])
  const like = useLikePost()
  const profile = href(`/train/people/${post.author.id}`)
  const stats = post.stats
  const chips = stats ? [
    stats.duration_s !== null && stats.duration_s > 0 ? spanText(stats.duration_s, t) : null,
    stats.sets > 0 ? t('social:post.sets', { count: stats.sets }) : null,
    stats.kg_lifted > 0 ? t('social:post.kg', { value: formatTotal(stats.kg_lifted, i18n.language) }) : null,
  ].filter((x): x is string => !!x) : []
  const free = post.kind === 'free'
  const when = postTime(post)
  const [burst, setBurst] = useState(0)
  /** Double tap: like (never unlike) and pop the flame — again on every double tap, liked or not. */
  const likeByDoubleTap = useCallback(() => {
    setBurst((n) => n + 1)
    if (!post.likes.liked_by_me) like.mutate({ postId: post.id, liked: true })
  }, [like, post.id, post.likes.liked_by_me])
  const textTap = useDoubleTap(likeByDoubleTap)
  const flame = (on: 'media' | 'text') => burst > 0 ? <LikeBurst key={burst} on={on} onDone={() => setBurst(0)} /> : null

  return (
    // On the phone the post fills the screen from edge to edge, as Instagram's do (Erik 2026-11-26):
    // out of the column's 20px gutter, no rounded corners, no shadow. From 560px, where the
    // 520px column stops filling the screen, it is a card again.
    <article className={`${CARD} overflow-hidden max-[559px]:-mx-5 max-[559px]:rounded-none max-[559px]:shadow-none`} data-testid="post-card" aria-labelledby={`post-${post.id}-title`}>
      <header className="flex items-center gap-3 px-4 pt-4">
        <Link to={profile} className="shrink-0 rounded-full" tabIndex={-1} aria-hidden="true">
          <Avatar name={post.author.display_name} url={post.author.avatar_url} size={40} />
        </Link>
        <div className="min-w-0 flex-1 leading-[1.3]">
          <Link to={profile} className="block truncate text-[0.98rem] font-semibold text-ink">{post.author.display_name}</Link>
          <p className="truncate text-[0.82rem] text-faint">
            <time dateTime={when}>{timeAgo(when, i18n.language)}</time>
            {post.program ? ` · ${names.program(post.program)}` : ''}
          </p>
        </div>
        {post.is_own ? (
          <button
            type="button" onClick={() => setSheet('edit')} aria-label={t(free ? 'social:post.menuFree' : 'social:post.menu')} aria-haspopup="dialog" data-testid="post-menu"
            className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted [touch-action:manipulation] hover:text-ink active:bg-paper-2"
          >
            <MoreIcon size={22} />
          </button>
        ) : null}
      </header>
      {free ? (
        <h2 id={`post-${post.id}-title`} className="sr-only">{t('social:post.freeLabel', { name: post.author.display_name })}</h2>
      ) : (
        <h2 id={`post-${post.id}-title`} className="mt-3 px-4 font-display text-[1.3rem] font-semibold leading-[1.15] text-ink [overflow-wrap:anywhere]">
          {(post.workout?.name ? names.workout(post.workout) : '') || t('social:post.untitled')}
        </h2>
      )}
      {post.media.length > 0 ? (
        <div className="relative mt-3">
          <SessionMediaGallery media={post.media} exerciseNames={Object.fromEntries(Object.entries(post.exercise_names).map(([id, name]) => [id, exName({ id, name })]))} flush onDoubleTap={likeByDoubleTap} />
          {flame('media')}
        </div>
      ) : null}
      {post.description ? (
        post.media.length > 0 ? <Description text={post.description} /> : (
          <div className="relative" onClick={textTap.onClick} onMouseDown={textTap.onMouseDown} data-testid="post-text-tap">
            <Description text={post.description} />
            {flame('text')}
          </div>
        )
      ) : null}
      {chips.length > 0 ? (
        <ul className="m-0 mt-3 flex list-none flex-wrap gap-1.5 px-4 p-0" aria-label={t('social:post.statsLabel')} data-testid="post-stats">
          {chips.map((c) => <li key={c} className={`${FACT} tabular-nums`}>{c}</li>)}
        </ul>
      ) : null}
      <div className="mt-3 flex items-center gap-1 border-t border-line-soft px-2 py-1.5">
        <button
          type="button"
          aria-pressed={post.likes.liked_by_me}
          aria-label={t('social:post.like')}
          onClick={() => like.mutate({ postId: post.id, liked: !post.likes.liked_by_me })}
          data-testid="like-button"
          className={`flex h-11 w-11 items-center justify-center rounded-full [touch-action:manipulation] transition-transform duration-150 active:scale-90 ${post.likes.liked_by_me ? 'text-accent' : 'text-ink hover:text-accent'}`}
        >
          <FlameIcon size={26} filled={post.likes.liked_by_me} />
        </button>
        {post.likes.count > 0 ? (
          <button
            type="button" onClick={() => setSheet('likers')} aria-haspopup="dialog" data-testid="likes-count"
            aria-label={t('social:post.likes', { count: post.likes.count })}
            className="-ml-1 min-h-[44px] min-w-[32px] shrink-0 whitespace-nowrap rounded-full px-1.5 text-[0.95rem] font-semibold tabular-nums text-ink [touch-action:manipulation] hover:underline"
          >
            {formatTotal(post.likes.count, i18n.language)}
          </button>
        ) : null}
        <button
          type="button" onClick={() => setSheet('comments')} aria-haspopup="dialog" data-testid="comments-button"
          aria-label={post.comments.count > 0 ? t('social:post.comments', { count: post.comments.count }) : t('social:post.comment')}
          className="ml-auto flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-3 text-[0.9rem] font-medium text-ink [touch-action:manipulation] hover:bg-paper-2 active:bg-paper-2"
        >
          <CommentIcon size={24} />
          <span className="tabular-nums">{post.comments.count > 0 ? formatTotal(post.comments.count, i18n.language) : t('social:post.comment')}</span>
        </button>
      </div>
      {like.error ? <p role="alert" className="px-4 pb-3 text-[0.85rem] text-danger">{apiErrorText(like.error)}</p> : null}
      {sheet === 'comments' ? <CommentsSheet post={post} onClose={closeComments} /> : null}
      {sheet === 'likers' ? <LikersSheet post={post} onClose={close} /> : null}
      {sheet === 'edit' && !free ? <EditPostSheet post={post} onClose={close} /> : null}
      {sheet === 'edit' && free ? <EditFreePostSheet post={post} onClose={close} onDeleted={onDeleted} /> : null}
    </article>
  )
}

/**
 * Two clicks within DOUBLE_TAP_MS on something that does nothing on a single click (the text of a
 * post without media). A click on a button inside ("mer") never counts. The second mousedown's
 * default is stopped so a double click does not select a word.
 */
function useDoubleTap(onDouble: () => void) {
  const last = useRef(0)
  return {
    onClick: (e: { target: EventTarget }) => {
      if (e.target instanceof Element && e.target.closest('button, a')) return
      const now = Date.now()
      if (now - last.current < DOUBLE_TAP_MS) { last.current = 0; onDouble() } else last.current = now
    },
    onMouseDown: (e: { detail: number; preventDefault: () => void }) => { if (e.detail > 1) e.preventDefault() },
  }
}

/**
 * The flame that pops up over the content on a double tap (globals.css `like-burst`), then goes:
 * paper with a soft shadow over a photo, the green over the text of a post without media.
 */
function LikeBurst({ on, onDone }: { on: 'media' | 'text'; onDone: () => void }) {
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden="true" data-testid="like-burst">
      <span className={`like-burst ${on === 'media' ? 'text-paper drop-shadow-[0_2px_10px_rgba(0,0,0,0.35)]' : 'text-accent'}`} onAnimationEnd={onDone}>
        <FlameIcon size={on === 'media' ? 104 : 72} filled inner={on === 'media' ? '#2f4739' : undefined} />
      </span>
    </div>
  )
}

/** The description: whole when short; four lines and "mer" when long. */
function Description({ text }: { text: string }) {
  const { t } = useTranslation('social')
  const long = text.length > 220 || text.split('\n').length > 4
  const [open, setOpen] = useState(false)
  return (
    <div className="mt-3 px-4">
      <p className={`whitespace-pre-line text-[0.98rem] leading-[1.55] text-ink [overflow-wrap:anywhere] ${long && !open ? 'line-clamp-4' : ''}`} data-testid="post-description">{text}</p>
      {long ? (
        <button type="button" onClick={() => setOpen((v) => !v)} className="mt-1 min-h-[32px] text-[0.9rem] font-medium text-muted [touch-action:manipulation] hover:text-ink">
          {open ? t('post.less') : t('post.more')}
        </button>
      ) : null}
    </div>
  )
}

function PersonRow({ person, onNavigate }: { person: Person; onNavigate: () => void }) {
  const href = useOrgHref()
  return (
    <li>
      <Link to={href(`/train/people/${person.id}`)} onClick={onNavigate} className="flex min-h-[56px] items-center gap-3 py-2 [touch-action:manipulation] active:bg-paper-2">
        <Avatar name={person.display_name} url={person.avatar_url} size={40} />
        <span className="min-w-0 flex-1 truncate text-[0.98rem] font-semibold text-ink">{person.display_name}</span>
      </Link>
    </li>
  )
}

/** Who liked the post. */
function LikersSheet({ post, onClose }: { post: Post; onClose: () => void }) {
  const { t } = useTranslation(['social', 'common'])
  const likers = useLikers(post.id, true)
  return (
    <Sheet label={t('social:post.likers')} closeLabel={t('common:actions.close')} onClose={onClose}>
      <div className="pt-2 pb-2">
        {likers.isLoading ? <p className="py-4 text-muted">{t('common:loading')}</p> : null}
        {likers.isError ? <p role="alert" className="py-4 text-danger">{apiErrorText(likers.error)}</p> : null}
        <ul className="m-0 list-none divide-y divide-line-soft p-0" data-testid="likers">
          {(likers.data ?? []).map((p) => <PersonRow key={p.id} person={p} onNavigate={onClose} />)}
        </ul>
      </div>
    </Sheet>
  )
}

/**
 * The comments of a post, oldest first, and the field to write one (≤ 500 characters). Each
 * comment you may delete — yours, or any on your own post — has a quiet "Ta bort", which asks
 * once more ("Ja, ta bort" / "Avbryt") before it deletes.
 */
function CommentsSheet({ post, onClose }: { post: Post; onClose: () => void }) {
  const { t, i18n } = useTranslation(['social', 'common'])
  const href = useOrgHref()
  const comments = useComments(post.id)
  const add = useAddComment(post.id)
  const remove = useDeleteComment(post.id)
  const [body, setBody] = useState('')
  // The field grows with what is typed, up to five lines (then it scrolls inside), and shrinks
  // back to one line once the comment is sent — never a one-line slit with the text scrolling away.
  const field = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = field.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight + (el.offsetHeight - el.clientHeight), COMMENT_FIELD_MAX_PX)}px`
  }, [body])
  // "Ta bort" asks once more right where it was tapped — a comment (and its notice) cannot be brought back.
  const [confirming, setConfirming] = useState<string | null>(null)
  const text = body.trim()
  const submit = (e: { preventDefault: () => void }) => {
    e.preventDefault()
    if (!text || add.isPending) return
    add.mutate(text, { onSuccess: () => setBody('') })
  }
  return (
    <Sheet label={t('social:post.commentsTitle')} closeLabel={t('common:actions.close')} onClose={onClose}>
      <div className="pt-2" data-testid="comments-sheet">
        {comments.isLoading ? <p className="py-4 text-muted">{t('common:loading')}</p> : null}
        {comments.isError ? <p role="alert" className="py-4 text-danger">{apiErrorText(comments.error)}</p> : null}
        {comments.data && comments.data.length === 0 ? <p className="py-4 text-[0.95rem] text-muted">{t('social:post.commentsEmpty')}</p> : null}
        <ul className="m-0 list-none space-y-4 p-0 py-2" data-testid="comments">
          {(comments.data ?? []).map((c) => (
            <li key={c.id} className="flex gap-3">
              <Link to={href(`/train/people/${c.author.id}`)} onClick={onClose} className="shrink-0" tabIndex={-1} aria-hidden="true">
                <Avatar name={c.author.display_name} url={c.author.avatar_url} size={36} />
              </Link>
              <div className="min-w-0 flex-1">
                <p className="text-[0.95rem] leading-[1.5] text-ink [overflow-wrap:anywhere]">
                  <Link to={href(`/train/people/${c.author.id}`)} onClick={onClose} className="mr-1.5 whitespace-nowrap font-semibold text-ink">{c.author.display_name}</Link>
                  <span className="whitespace-pre-line">{c.body}</span>
                </p>
                <p className="mt-0.5 flex items-center gap-3 text-[0.8rem] text-faint">
                  <time dateTime={c.created_at}>{timeAgo(c.created_at, i18n.language)}</time>
                  {c.can_delete && confirming !== c.id ? (
                    <button
                      type="button" onClick={() => setConfirming(c.id)} disabled={remove.isPending}
                      className="min-h-[32px] font-medium text-muted [touch-action:manipulation] hover:text-danger disabled:opacity-50"
                      aria-label={t('social:post.deleteCommentOf', { name: c.author.display_name })}
                    >
                      {t('social:post.deleteComment')}
                    </button>
                  ) : null}
                  {c.can_delete && confirming === c.id ? (
                    <span className="flex items-center gap-3" data-testid="confirm-delete-comment">
                      <button
                        type="button" disabled={remove.isPending}
                        onClick={() => remove.mutate(c.id, { onSettled: () => setConfirming(null) })}
                        className="min-h-[32px] whitespace-nowrap font-semibold text-danger [touch-action:manipulation] disabled:opacity-50"
                      >
                        {t('social:post.deleteCommentConfirm')}
                      </button>
                      <button
                        type="button" onClick={() => setConfirming(null)}
                        className="min-h-[32px] whitespace-nowrap font-medium text-muted [touch-action:manipulation] hover:text-ink"
                      >
                        {t('social:post.deleteCommentCancel')}
                      </button>
                    </span>
                  ) : null}
                </p>
              </div>
            </li>
          ))}
        </ul>
        {remove.error ? <p role="alert" className="text-[0.85rem] text-danger">{apiErrorText(remove.error)}</p> : null}
        <form onSubmit={submit} className="sticky bottom-0 -mx-1 mt-2 flex items-end gap-2 bg-paper px-1 pb-2 pt-3">
          <label htmlFor={`comment-${post.id}`} className="sr-only">{t('social:post.commentLabel')}</label>
          <Textarea
            id={`comment-${post.id}`}
            ref={field}
            rows={1}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e) }}
            maxLength={COMMENT_MAX}
            placeholder={t('social:post.commentPlaceholder')}
            enterKeyHint="send"
            className="min-h-[48px] !resize-none"
          />
          <button
            type="submit" disabled={!text || add.isPending} aria-label={t('social:post.send')}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-accent text-paper transition-transform duration-150 active:scale-95 disabled:opacity-40 [touch-action:manipulation]"
          >
            <SendIcon size={20} />
          </button>
        </form>
        {add.error ? <p role="alert" className="pb-2 text-[0.85rem] text-danger">{apiErrorText(add.error)}</p> : null}
      </div>
    </Sheet>
  )
}

/** Five lines of the 16px / 1.55 field plus its padding and hairline — then the field scrolls. */
const COMMENT_FIELD_MAX_PX = 148

/** Your own post: change the description (what your followers read) — the session itself stays as logged. */
function EditPostSheet({ post, onClose }: { post: Post; onClose: () => void }) {
  const { t } = useTranslation(['social', 'sessions', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const qc = useQueryClient()
  const update = useUpdatePost(orgId, post.id)
  const [text, setText] = useState(post.description ?? '')
  const save = (e: FormEvent) => {
    e.preventDefault()
    const description = text.trim() === '' ? null : text.trim()
    update.mutate(description, {
      onSuccess: (p) => {
        patchPost(qc, post.id, (x) => ({ ...x, description: p.description, updated_at: p.updated_at }))
        onClose()
      },
    })
  }
  return (
    <Sheet label={t('social:post.editTitle')} closeLabel={t('common:actions.close')} onClose={onClose}>
      <form onSubmit={save} className="space-y-4 pt-4 pb-2" data-testid="edit-post-sheet">
        <div>
          <label htmlFor={`desc-${post.id}`} className="mb-2 block text-[0.95rem] font-medium text-ink">{t('social:post.descriptionLabel')}</label>
          <Textarea id={`desc-${post.id}`} value={text} onChange={(e) => setText(e.target.value)} maxLength={POST_LIMITS.descriptionMax} rows={5} className="!resize-none" />
          <p className="mt-1 text-[0.82rem] text-faint">{t('social:post.descriptionHint')}</p>
        </div>
        {update.error ? <p role="alert" className="text-[0.85rem] text-danger">{apiErrorText(update.error)}</p> : null}
        <button type="submit" className={PRIMARY} disabled={update.isPending}>{t('social:post.save')}</button>
        <p className="text-center">
          <Link to={href(`/train/history/${post.id}`)} onClick={onClose} className="inline-flex min-h-[44px] items-center text-[0.9rem] font-medium text-muted underline decoration-line underline-offset-4 hover:text-ink">
            {t('social:post.openSession')}
          </Link>
        </p>
      </form>
    </Sheet>
  )
}

/**
 * Your own free post (§8.3): change the text and the images/videos — the same picker as the
 * composer — or delete it for real ("Ta bort inlägget" asks once more). Every change waits for
 * Spara, the way the text always has: × only takes an item off the list here, and closing without
 * saving brings it back. A new file has to be on the server to be converted and uploaded, so it goes
 * at once — onto a never-shared draft of this sheet's own, which nobody sees; Spara is ONE call
 * (`PATCH { description, media }`, the whole list in order) that moves the new files onto the post
 * and drops the ones taken off, all of it or none of it, so a failed Spara can simply be tried
 * again. Closing the sheet, saved or not, throws that draft away (after its uploads settle). A
 * shared post keeps text or at least one image/video: Spara says so before anything is sent (the
 * server says no too).
 */
function EditFreePostSheet({ post, onClose, onDeleted }: { post: Post; onClose: () => void; onDeleted?: () => void }) {
  const { t } = useTranslation(['social', 'common'])
  const create = useCreatePost()
  const update = useUpdateFreePost(post.id)
  const del = useDeletePost()
  const [text, setText] = useState(post.description ?? '')
  // What the post will have after Spara: the media it had minus those taken off, plus the new ones.
  const [kept, setKept] = useState<SessionMedia[]>(post.media)
  const [added, setAdded] = useState<SessionMedia[]>([])
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const needsContent = (err: unknown) => (err instanceof ApiError && err.code === 'post_needs_content' ? t('social:post.needsContent') : apiErrorText(err))
  // The draft the new files wait on until Spara (created with the first one), the uploads and the
  // Spara on their way — the close waits for them before it throws the draft away.
  const staging = useRef<Promise<string> | null>(null)
  const stagingId = useRef<string | null>(null)
  const inFlight = useRef(new Set<Promise<unknown>>())
  const closed = useRef(false)

  const ensureStaging = useCallback((): Promise<string> => {
    staging.current ??= create.mutateAsync({ draft: true }).then((p) => { stagingId.current = p.id; return p.id })
    // a failed create may be tried again with the next file
    staging.current.catch(() => { staging.current = null })
    return staging.current
  }, [create])

  const track = <T,>(p: Promise<T>): Promise<T> => {
    inFlight.current.add(p)
    void p.finally(() => inFlight.current.delete(p)).catch(() => undefined)
    return p
  }

  const upload = useCallback(async (p: MediaUpload) => {
    if (closed.current) throw new Error('sheet_closed')
    const m = await track(ensureStaging().then((id) => {
      if (closed.current) throw new Error('sheet_closed')
      return uploadPostMedia(id, p)
    }))
    setAdded((list) => [...list, m])
    return m
  }, [ensureStaging])
  const remove = useCallback(async (mediaId: string) => {
    if (stagingId.current && added.some((m) => m.id === mediaId)) {
      // a new file, never the post's: off its draft at once (the draft holds at most 10 too)
      await removePostMedia(stagingId.current, mediaId)
      setAdded((list) => list.filter((m) => m.id !== mediaId))
    } else {
      setKept((list) => list.filter((m) => m.id !== mediaId))
    }
  }, [added])

  // Closed (saved or not): the draft goes with whatever is still on it — after the uploads and a
  // Spara on their way settle (a saved file has moved onto the post by then). The setup re-opens
  // the sheet: StrictMode cleans every effect up once right after mounting (nothing exists yet).
  useEffect(() => {
    closed.current = false
    return () => {
      closed.current = true
      const pending = staging.current
      if (!pending) return
      const waiting = [...inFlight.current]
      void pending
        .then(async (id) => { await Promise.allSettled(waiting); await deletePost(id) })
        .catch(() => undefined)
    }
  }, [])
  // The page itself goes away: React never unmounts — throw the draft away with a request that
  // outlives the page (not while Spara is on its way: it may still move the files).
  useEffect(() => {
    const onHide = () => {
      const id = stagingId.current
      if (!id || inFlight.current.size > 0) return
      closed.current = true
      staging.current = null
      stagingId.current = null
      deleteDraftWhileUnloading(id)
    }
    window.addEventListener('pagehide', onHide)
    return () => window.removeEventListener('pagehide', onHide)
  }, [])

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (saving || busy) return
    const description = text.trim() === '' ? null : text.trim()
    const ids = [...kept, ...added].map((m) => m.id)
    setError(null)
    if (description === null && ids.length === 0) return setError(new ApiError(409, 'post_needs_content'))
    const mediaChanged = ids.join() !== post.media.map((m) => m.id).join()
    setSaving(true)
    try {
      // one call, all or nothing: the cached post becomes the server's answer
      await track(update.mutateAsync(mediaChanged ? { description, media: ids } : { description }))
      onClose()
    } catch (err) {
      setError(err)
      setSaving(false)
    }
  }
  return (
    <Sheet label={t('social:post.editFreeTitle')} closeLabel={t('common:actions.close')} onClose={onClose}>
      <form onSubmit={(e) => { void save(e) }} className="space-y-5 pt-4 pb-2" data-testid="edit-free-post-sheet">
        <div>
          <label htmlFor={`desc-${post.id}`} className="mb-2 block text-[0.95rem] font-medium text-ink">{t('social:composer.label')}</label>
          <Textarea id={`desc-${post.id}`} value={text} onChange={(e) => setText(e.target.value)} maxLength={POST_LIMITS.descriptionMax} rows={4} placeholder={t('social:composer.placeholder')} className="!resize-none" />
          <p className="mt-1 text-[0.82rem] text-faint">{t('social:post.freeHint')}</p>
        </div>
        <div>
          <p className="mb-2 text-[0.95rem] font-medium text-ink">{t('social:composer.media')}</p>
          <MediaPicker media={[...kept, ...added]} upload={upload} remove={remove} onBusyChange={setBusy} undo={false} />
        </div>
        {error ? <p role="alert" className="text-[0.85rem] text-danger">{needsContent(error)}</p> : null}
        <button type="submit" className={PRIMARY} disabled={saving || busy}>{t('social:post.save')}</button>
        <div className="border-t border-line-soft pt-4 text-center">
          {confirmDelete ? (
            <div data-testid="confirm-delete-post">
              <p className="text-[0.92rem] text-ink">{t('social:post.deletePostQuestion')}</p>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <button
                  type="button" disabled={del.isPending} className={DANGER_SMALL}
                  onClick={() => del.mutate(post.id, { onSuccess: () => { onClose(); onDeleted?.() } })}
                >
                  {t('social:post.deletePostConfirm')}
                </button>
                <button type="button" className={QUIET_SMALL} onClick={() => setConfirmDelete(false)}>{t('social:post.deletePostCancel')}</button>
              </div>
              {del.error ? <p role="alert" className="mt-2 text-[0.85rem] text-danger">{apiErrorText(del.error)}</p> : null}
            </div>
          ) : (
            <button
              type="button" onClick={() => setConfirmDelete(true)} data-testid="delete-post"
              className="inline-flex min-h-[44px] items-center text-[0.9rem] font-medium text-muted underline decoration-line underline-offset-4 [touch-action:manipulation] hover:text-danger"
            >
              {t('social:post.deletePost')}
            </button>
          )}
        </div>
      </form>
    </Sheet>
  )
}
