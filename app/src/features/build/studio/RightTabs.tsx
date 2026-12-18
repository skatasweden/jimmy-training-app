import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export type RightTab = 'exercises' | 'workouts'

const TAB = (on: boolean) => `min-h-[32px] min-w-0 flex-1 whitespace-nowrap rounded-full px-3 text-[0.9rem] font-medium transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-40 ${on ? 'bg-ink text-paper' : 'text-muted hover:text-ink'}`

/**
 * The program studio's right pane (spec 2026-12-18 §8.3): two tabs on the inset track — Övningar
 * (THE library, adding into the selected day's workout) and Pass (your workouts, adding days).
 * Both stay mounted, so a search survives a switch. The outline's "+" and Byt pass set the tab from
 * outside; Övningar is disabled with the reason when the day has no workout.
 */
export function RightTabs({ tab, onTab, exercisesBlocked, exercises, workouts }: {
  tab: RightTab
  onTab: (t: RightTab) => void
  /** Why Övningar cannot be used now (a rest day, no day) — or null. */
  exercisesBlocked: string | null
  exercises: ReactNode
  workouts: ReactNode
}) {
  const { t } = useTranslation('build')
  const shown: RightTab = exercisesBlocked ? 'workouts' : tab
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="right-tabs">
      <div className="shrink-0 px-4 pt-3">
        <div role="tablist" aria-label={t('build:studio.program.tabs.label')} className="flex rounded-full bg-paper-2 p-1">
          <button type="button" role="tab" id="studio-tab-exercises" aria-selected={shown === 'exercises'} aria-controls="studio-tabpanel-exercises" disabled={!!exercisesBlocked} title={exercisesBlocked ?? undefined} onClick={() => onTab('exercises')} className={TAB(shown === 'exercises')}>{t('build:studio.program.tabs.exercises')}</button>
          <button type="button" role="tab" id="studio-tab-workouts" aria-selected={shown === 'workouts'} aria-controls="studio-tabpanel-workouts" onClick={() => onTab('workouts')} className={TAB(shown === 'workouts')}>{t('build:studio.program.tabs.workouts')}</button>
        </div>
      </div>
      <div role="tabpanel" id="studio-tabpanel-exercises" aria-labelledby="studio-tab-exercises" hidden={shown !== 'exercises'} className={shown === 'exercises' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>{exercises}</div>
      <div role="tabpanel" id="studio-tabpanel-workouts" aria-labelledby="studio-tab-workouts" hidden={shown !== 'workouts'} className={shown === 'workouts' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>{workouts}</div>
    </div>
  )
}
