import { useTranslation } from 'react-i18next'
import { useMyFavorites, useToggleFavorite } from '@/hooks/useFavorites'

/**
 * ★ toggle (44×44, `aria-pressed`) backed by the caller's favourites list — rendered on the
 * favourites page rows, the active session header and the athlete's record page. Hidden until the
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
      className={`inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded [touch-action:manipulation] transition-colors duration-200 active:scale-[0.96] ${on ? 'text-accent' : 'text-faint hover:text-ink'}`}
      data-testid="favorite-star"
    >
      <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <path d="M12 3.5l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6L3.3 9.8l6.1-.7z" />
      </svg>
    </button>
  )
}
