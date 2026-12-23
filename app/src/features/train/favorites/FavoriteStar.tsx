import { useTranslation } from 'react-i18next'
import { useFavoritePrograms, useMyFavorites, useToggleFavorite, useToggleFavoriteProgram } from '@/hooks/useFavorites'

/**
 * The favourite toggle (48×48, `aria-pressed`): a star — outline = not a favourite, solid = a
 * favourite — the same star as the Favoriter tab in the bottom bar, so the two read as one
 * thing. Backed by the caller's favourites list; rendered on the favourites page rows, the active
 * session header and the session record page, and — `ProgramStar` — on a program's post and page.
 * Hidden until the list has loaded (no flash of the wrong state). Idempotent PUT / DELETE; a failure
 * (the workout was deleted meanwhile) reports through `onError`.
 */
export function FavoriteStar({ orgId, workoutId, onError }: { orgId: string; workoutId: string; onError?: () => void }) {
  const fav = useMyFavorites(orgId)
  const toggle = useToggleFavorite(orgId)
  if (!fav.data) return null
  const on = fav.data.some((f) => f.workout_id === workoutId)
  return <Star on={on} pending={toggle.isPending} toggle={() => toggle.mutateAsync({ workoutId, on: !on })} onError={onError} />
}

/** The same star for a program (spec 2026-12-23 §F): saved for later, not followed. */
export function ProgramStar({ orgId, programId, onError }: { orgId: string; programId: string; onError?: () => void }) {
  const fav = useFavoritePrograms(orgId)
  const toggle = useToggleFavoriteProgram(orgId)
  if (!fav.data) return null
  const on = fav.data.some((f) => f.program_id === programId)
  return <Star on={on} pending={toggle.isPending} toggle={() => toggle.mutateAsync({ programId, on: !on })} onError={onError} />
}

function Star({ on, pending, toggle, onError }: { on: boolean; pending: boolean; toggle: () => Promise<unknown>; onError?: () => void }) {
  const { t } = useTranslation('favorites')
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={on ? t('star.remove') : t('star.add')}
      disabled={pending}
      onClick={() => void toggle().catch(() => onError?.())}
      className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded text-ink [touch-action:manipulation] transition-transform duration-150 active:scale-90"
      data-testid="favorite-star"
    >
      <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="m12 3.4 2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6-4.4-4.2 6-.8L12 3.4Z" />
      </svg>
    </button>
  )
}
