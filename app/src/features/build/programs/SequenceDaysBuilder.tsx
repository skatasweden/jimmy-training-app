import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useWorkouts, type WorkoutSummary } from '@/hooks/useWorkouts'
import type { FromState } from '@/components/ui/BackLink'
import { canAddDays, dayTitle, duplicateDay, followAdoptedKey, newRestDraft, newWorkoutDraft, type DayDraft } from '@/lib/program-days'
import { PROGRAM_LIMITS } from '@/hooks/usePrograms'
import { Sheet } from '@/components/ui/Sheet'
import { SortableRows } from '@/components/ui/SortableRows'
import { SoftCard } from '@/components/soft/SoftCard'
import { FACT, PRIMARY, QUIET, QUIET_SMALL, START_SMALL } from '@/components/soft/soft'
import { PlusIcon } from '@/features/train/session/icons'
import { DayFields } from './DayFields'
import { WorkoutPicker } from './WorkoutPicker'
import { useContentName } from '@/hooks/useContentName'
import { Chevron, SectionHead, Thumb } from '../ui'

/**
 * The sequence-mode editor (Skapa, 2026-12-17): the days in one white card ("Dag 1, Dag 2 …") —
 * the drag handle, the workout's cover, its name and what it holds. A tap on a day opens its
 * sheet: label, notes, valfritt, move, duplicate, remove. "Lägg till dag" opens the workout picker in a
 * sheet. Controlled: the editor page owns `drafts` and autosaves them. Positions are never stored
 * client-side — array order IS the sequence.
 */
export function SequenceDaysBuilder({
  orgId,
  drafts,
  onChange,
  errors = {},
  workoutHref,
  linkState,
}: {
  orgId: string
  drafts: DayDraft[]
  onChange: (next: DayDraft[], opts?: { structural?: boolean }) => void
  /** Per-day error text keyed by draft.key (from validateDayDraft on save). */
  errors?: Record<string, string>
  /** Drill-down (spec 2026-08-28 D2): the day title links to the workout editor when this is set. */
  workoutHref?: (workoutId: string) => string
  /** Router state for the drill-down link so the workout editor can point back here. */
  linkState?: { from: FromState }
}) {
  const names = useContentName()
  const { t } = useTranslation(['programs', 'build', 'common'])
  // the covers come from the workout list (one cached call — the picker reads the same one); a day carries only the workout's id
  const library = useWorkouts(orgId)
  const cover = (id: string) => library.data?.find((w) => w.id === id)?.cover_url ?? null
  const [picking, setPicking] = useState(false)
  const [openKey, setOpenKey] = useState<string | null>(null)
  // A new day's save swaps its key for the server id: the open sheet follows it instead of closing.
  const [seen, setSeen] = useState(drafts)
  if (seen !== drafts) {
    setSeen(drafts)
    const k = followAdoptedKey(seen, drafts, openKey)
    if (k !== openKey) setOpenKey(k)
  }
  const open = openKey ? drafts.find((d) => d.key === openKey) ?? null : null
  const openIndex = open ? drafts.indexOf(open) : -1
  const roomForOne = canAddDays(drafts, 1)

  function remove(key: string) {
    setOpenKey(null)
    onChange(drafts.filter((d) => d.key !== key), { structural: true })
  }
  function patch(key: string, d: DayDraft) {
    onChange(drafts.map((x) => (x.key === key ? d : x)))
  }
  function move(key: string, dir: -1 | 1) {
    const i = drafts.findIndex((d) => d.key === key)
    const to = i + dir
    if (i < 0 || to < 0 || to >= drafts.length) return
    const next = [...drafts]
    const [d] = next.splice(i, 1)
    next.splice(to, 0, d!)
    onChange(next, { structural: true })
  }
  /** Duplicera dagen (spec 2026-12-18 §8.4): the copy lands right after the day and its sheet opens, so the coach edits the copy. */
  function duplicate(key: string) {
    const i = drafts.findIndex((d) => d.key === key)
    if (i < 0 || !canAddDays(drafts, 1)) return
    const next = duplicateDay(drafts, key)
    onChange(next, { structural: true })
    setOpenKey(next[i + 1]!.key)
  }
  function addWorkout(w: WorkoutSummary) {
    onChange([...drafts, newWorkoutDraft(w)], { structural: true })
    setPicking(false)
  }
  function addRest() {
    onChange([...drafts, newRestDraft(t('programs:days.rest'))], { structural: true })
    setPicking(false)
  }

  return (
    <section className="space-y-3" aria-labelledby="pgDays">
      <SectionHead id="pgDays" title={t('build:days.title')} action={drafts.length > 0 ? <button type="button" onClick={() => setPicking(true)} className={START_SMALL}><PlusIcon size={16} />{t('programs:days.add')}</button> : null} />

      {drafts.length === 0 ? (
        <SoftCard className="text-center">
          <p className="text-[0.95rem] leading-[1.6] text-muted">{t('programs:days.empty')}</p>
          <button type="button" onClick={() => setPicking(true)} className={`${PRIMARY} mt-4`}><PlusIcon size={18} />{t('programs:days.add')}</button>
        </SoftCard>
      ) : (
        <SortableRows
          tone="soft"
          ids={drafts.map((d) => d.key)}
          onReorder={(keys) => onChange(keys.map((k) => drafts.find((d) => d.key === k)!), { structural: true })}
          labels={{ drag: t('programs:days.drag'), moveUp: t('programs:days.moveUp'), moveDown: t('programs:days.moveDown') }}
          testId="program-days"
          rowTestId={(i) => `program-day-${i}`}
          renderItem={(key, i) => {
            const d = drafts.find((x) => x.key === key)
            if (!d) return null
            const err = errors[d.key]
            const title = dayTitle(d, t('programs:days.rest'))
            const meta: string[] = [t('programs:days.dayN', { n: i + 1 })]
            if (d.workout) {
              meta.push(t('programs:days.exercises', { count: d.workout.exercise_count }))
              if (d.workout.est_duration_min) meta.push(t('programs:days.minutes', { n: d.workout.est_duration_min }))
            }
            return (
              <button type="button" onClick={() => setOpenKey(d.key)} aria-haspopup="dialog" className="flex min-h-[80px] w-full items-center gap-3 py-3 text-left [touch-action:manipulation] active:opacity-70">
                {d.workout ? <Thumb url={cover(d.workout.id)} name={title} /> : <span className="flex h-[56px] w-[56px] shrink-0 items-center justify-center rounded-control bg-rest text-[0.8rem] font-medium text-rest-ink">{t('programs:days.restBadge')}</span>}
                <span className="min-w-0 flex-1">
                  <span className={`block font-display text-[1.08rem] leading-[1.2] [overflow-wrap:anywhere] ${d.workout?.deleted ? 'text-faint line-through' : 'text-ink'}`} data-testid={`day-title-${i}`}>{title}</span>
                  <span className="mt-1 block text-[0.85rem] text-muted">{meta.join(' · ')}</span>
                  {d.is_optional ? <span className={`${FACT} mt-1.5`}>{t('programs:days.optionalBadge')}</span> : null}
                  {err ? <span role="alert" className="mt-1 block text-[0.85rem] text-danger">{err}</span> : null}
                </span>
                <Chevron />
              </button>
            )
          }}
        />
      )}

      {picking ? createPortal(
        <Sheet label={t('programs:days.add')} closeLabel={t('common:actions.close')} onClose={() => setPicking(false)}>
          <div className="mt-3"><WorkoutPicker orgId={orgId} onPick={addWorkout} onRest={addRest} /></div>
        </Sheet>,
        document.body,
      ) : null}

      {open ? createPortal(
        <Sheet label={`${t('programs:days.dayN', { n: openIndex + 1 })} · ${dayTitle(open, t('programs:days.rest'))}`} closeLabel={t('common:actions.close')} onClose={() => setOpenKey(null)}>
          <div className="mt-2 space-y-6" data-testid="day-sheet">
            {workoutHref && open.workout && !open.workout.deleted ? (
              <Link to={workoutHref(open.workout.id)} state={linkState} className="inline-flex min-h-[44px] items-center text-[0.9rem] font-medium text-accent underline underline-offset-4">{t('build:days.openWorkout')}</Link>
            ) : null}
            <DayFields draft={open} onChange={(nd) => patch(open.key, nd)} error={errors[open.key]} />
            <div className="flex gap-2">
              <button type="button" className={`${QUIET_SMALL} flex-1`} disabled={openIndex <= 0} onClick={() => move(open.key, -1)}>↑ {t('programs:days.moveUp')}</button>
              <button type="button" className={`${QUIET_SMALL} flex-1`} disabled={openIndex >= drafts.length - 1} onClick={() => move(open.key, 1)}>↓ {t('programs:days.moveDown')}</button>
            </div>
            <div>
              <button type="button" className={`${QUIET_SMALL} w-full`} disabled={!roomForOne} aria-describedby={roomForOne ? undefined : 'seq-dup-reason'} onClick={() => duplicate(open.key)}>{t('build:programs.duplicateDay')}</button>
              {roomForOne ? null : <p id="seq-dup-reason" className="mt-1.5 text-[0.85rem] text-muted">{t('build:programs.tooMany', { max: PROGRAM_LIMITS.daysMax })}</p>}
            </div>
            <div className="space-y-2">
              <button type="button" className={PRIMARY} onClick={() => setOpenKey(null)}>{t('build:rows.done')}</button>
              <button type="button" className={`${QUIET} w-full text-danger`} onClick={() => remove(open.key)}>{t('programs:days.remove')}</button>
            </div>
          </div>
        </Sheet>,
        document.body,
      ) : null}
    </section>
  )
}
