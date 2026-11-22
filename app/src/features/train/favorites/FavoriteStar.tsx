import { useTranslation } from 'react-i18next'
import { useMyFavorites, useToggleFavorite } from '@/hooks/useFavorites'

/**
 * The favourite toggle (48×48, `aria-pressed`): a heart — outline = not a favourite, solid = a
 * favourite — the same heart as the Favoriter tab in the bottom bar, so the two read as one
 * thing. Backed by the caller's favourites list; rendered on the favourites page rows, the active
 * session header and the session record page. Hidden until the
 * list has loaded (no flash of the wrong state). Idempotent PUT / DELETE; a failure (the workout
 * was deleted meanwhile) reports through `onError`.
 */
export function FavoriteStar({ orgId, workoutId, onError }: { orgId: string; workoutId: string; onError?: () => void }) {
  const { t } = useTranslation('favorites')
  const fav = useMyFavorites(orgId)
  const toggle = useToggleFavorite(orgId)
  if (!fav.data) return null
  const on = fav.data.some((f) => f.workout_id === workoutId)
  async function onClick() {
    try {
      await toggle.mutateAsync({ workoutId, on: !on })
    } catch {
      onError?.()
    }
  }
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={on ? t('star.remove') : t('star.add')}
      disabled={toggle.isPending}
      onClick={() => void onClick()}
      className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded text-ink [touch-action:manipulation] transition-transform duration-150 active:scale-90"
      data-testid="favorite-star"
    >
      <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 20.4s-8-4.9-8-10.6a4.6 4.6 0 0 1 8-3.1 4.6 4.6 0 0 1 8 3.1c0 5.7-8 10.6-8 10.6Z" />
      </svg>
    </button>
  )
}
