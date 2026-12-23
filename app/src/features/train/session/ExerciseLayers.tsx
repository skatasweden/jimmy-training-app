import { useTranslation } from 'react-i18next'
import type { PreviousSets, Session, SnapshotRow } from '@/hooks/useSessions'
import { Sheet } from '@/components/ui/Sheet'
import { breakAfterSlash } from '@/lib/text'
import { useVariant } from '@/lib/variant'
import { useExerciseName } from '@/hooks/useExerciseName'
import { useOwnText } from '@/hooks/useOwnText'
import { ASK, NAME } from './CardHead'
import { ExerciseClip } from './Clip'
import { ExerciseDetail } from './ExerciseDetail'
import { FullLayer } from './FullLayer'
import { ChevronRightIcon, MoreIcon } from './icons'
import { SessionMediaPicker } from './media/SessionMediaPicker'
import { PreviousLine } from './SetFields'
import { roundAsk } from './ask'

/** A soft row of a menu in the session: 56px, the whole width. */
export const MENU_ITEM = 'flex min-h-[56px] w-full items-center justify-between gap-2 rounded-full bg-paper-2 px-5 text-left text-[0.95rem] font-medium text-ink active:bg-paper-3 disabled:opacity-40 [touch-action:manipulation]'

/** One thing a menu can do. */
export interface MenuAction { key: string; label: string; run: () => void }

/** An exercise that shares its card with others, in the large: its film, what to do, the last time and how it is done. */
export function ExerciseFilm({ orgId, row, previous, onMenu, onClose }: { orgId: string; row: SnapshotRow; previous: PreviousSets | null; onMenu: () => void; onClose: () => void }) {
  const exName = useExerciseName()
  const own = useOwnText()
  const { t } = useTranslation(['sessions', 'workouts'])
  const variant = useVariant()
  const name = exName(row.exercise)
  return (
    <FullLayer
      label={name} closeLabel={t('sessions:actions.close')} onClose={onClose} testId="exercise-film"
      action={<button type="button" onClick={onMenu} aria-haspopup="dialog" aria-label={t('sessions:view.more', { name })} className="flex h-12 w-12 items-center justify-center rounded-full text-ink active:bg-paper-2 [touch-action:manipulation]"><MoreIcon /></button>}
    >
      <div className="pb-[calc(2rem+env(safe-area-inset-bottom))]">
        <ExerciseClip orgId={orgId} exerciseId={row.exercise_id} className="mt-1 rounded-card" />
        <div className="px-1 pt-4">
          <h2 className={`${NAME} font-display text-[1.6rem] font-semibold leading-[1.15] tracking-[-0.02em] text-ink`}>{breakAfterSlash(name)}</h2>
          <p className={`mt-1 ${ASK}`}>{roundAsk(row, t, variant)}</p>
          {row.prescription.notes ? <p className="mt-2 whitespace-pre-line text-[0.97rem] leading-[1.5] text-ink">{own.text(row.prescription.notes, row.prescription.notes_translations)}</p> : null}
          <PreviousLine previous={previous} />
          <div className="mt-4"><ExerciseDetail orgId={orgId} exerciseId={row.exercise_id} /></div>
        </div>
      </div>
    </FullLayer>
  )
}

/** Everything rare about one exercise: what can be done with it, how it is performed, and the person's own pictures of it. */
export function ExerciseSheet({ orgId, session, row, actions, onClose }: { orgId: string; session: Session; row: SnapshotRow; actions: MenuAction[]; onClose: () => void }) {
  const exName = useExerciseName()
  const { t } = useTranslation('sessions')
  return (
    <Sheet label={exName(row.exercise)} closeLabel={t('actions.close')} onClose={onClose}>
      <div className="space-y-6 pt-4" data-testid="exercise-sheet">
        <Actions actions={actions} />
        <section>
          <p className="mb-2 text-[0.95rem] font-medium text-ink">{t('view.howTo')}</p>
          <ExerciseDetail orgId={orgId} exerciseId={row.exercise_id} />
        </section>
        <section className="border-t border-line-soft pt-5" data-testid="exercise-media">
          <p className="mb-1 text-[0.95rem] font-medium text-ink">{t('media.addToExercise')}</p>
          <p className="mb-3 text-[0.85rem] text-muted">{t('media.addToExerciseHint')}</p>
          <SessionMediaPicker orgId={orgId} session={session} exerciseId={row.exercise_id} />
        </section>
      </div>
    </Sheet>
  )
}

/** The menu of a card that holds several exercises: what can be done with all of them, and the way to each one. */
export function BlockSheet({ title, rows, actions, onExercise, onClose }: { title: string; rows: SnapshotRow[]; actions: MenuAction[]; onExercise: (row: SnapshotRow) => void; onClose: () => void }) {
  const exName = useExerciseName()
  const { t } = useTranslation('sessions')
  return (
    <Sheet label={title} closeLabel={t('actions.close')} onClose={onClose}>
      <div className="space-y-6 pt-4" data-testid="block-sheet">
        <Actions actions={actions} />
        <ul className="m-0 list-none divide-y divide-line-soft overflow-hidden rounded-card bg-surface p-0 shadow-card">
          {rows.map((row) => (
            <li key={row.position}>
              <button type="button" onClick={() => onExercise(row)} aria-haspopup="dialog" className="flex min-h-[60px] w-full items-center gap-3 px-5 py-2 text-left active:bg-paper-2 [touch-action:manipulation]">
                <span className="min-w-0 flex-1 text-[1rem] font-medium leading-[1.3] text-ink">{breakAfterSlash(exName(row.exercise))}</span>
                <ChevronRightIcon size={20} className="shrink-0 text-faint" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Sheet>
  )
}

function Actions({ actions }: { actions: MenuAction[] }) {
  if (actions.length === 0) return null
  return (
    <div className="space-y-2">
      {actions.map((a) => <button key={a.key} type="button" onClick={a.run} className={MENU_ITEM}>{a.label}</button>)}
    </div>
  )
}
