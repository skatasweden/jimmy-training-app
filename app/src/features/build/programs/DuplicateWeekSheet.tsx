import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { PROGRAM_LIMITS } from '@/hooks/usePrograms'
import { useDuplicateWorkout } from '@/hooks/useWorkouts'
import { apiErrorText } from '@/lib/api-errors'
import { canAddDays, copyWeek, weekDays, type DayDraft, type DayWorkoutRef } from '@/lib/program-days'
import { Pills } from '@/components/ui/Pills'
import { Segmented } from '@/components/ui/Segmented'
import { Sheet } from '@/components/ui/Sheet'
import { PRIMARY, QUIET } from '@/components/soft/soft'

export type DuplicateWeekMode = 'replace' | 'append'
export interface DuplicateWeekChoice {
  /** The target week; `lengthWeeks + 1` = a new week. */
  to: number
  mode: DuplicateWeekMode
  ownCopies: boolean
}

const MODES = ['replace', 'append'] as const

/** Two overlapping sheets: the duplicate icon of the week pill (24 grid, stroke 2, like the session icons). */
export function CopyIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M15.5 5.5v-.5a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 5v8A1.5 1.5 0 0 0 6 14.5h.5" />
    </svg>
  )
}

/**
 * Duplicera veckan (spec 2026-12-18 §8.4) — THE `Sheet`, portalled to `<body>`: the target week as
 * pills (every other week + "Ny vecka" while below 52), Ersätt / Lägg till when the target already
 * has days, Med egna kopior av passen (when the week has a workout), then Duplicera / Avbryt. It
 * only chooses; the grid does the copy (`copyWeek`, after duplicating the workouts) and the
 * editor saves it through the one days PUT. `onConfirm` may be async — the grid shows its
 * progress (`busy`) and an error (`error`) here, and the sheet cannot be closed while it runs.
 */
export function DuplicateWeekSheet({
  week,
  lengthWeeks,
  drafts,
  onCancel,
  onConfirm,
  busyLabel = null,
  error = null,
}: {
  week: number
  lengthWeeks: number
  drafts: DayDraft[]
  onCancel: () => void
  onConfirm: (choice: DuplicateWeekChoice) => void
  /** While the grid works on a confirm: the button's text ("Kopierar passen … (1 av 3)"); everything is disabled. */
  busyLabel?: string | null
  error?: string | null
}) {
  const { t } = useTranslation(['build', 'common'])
  const canGrow = lengthWeeks < PROGRAM_LIMITS.lengthWeeksMax
  const newWeek = lengthWeeks + 1
  const targets = [...Array.from({ length: lengthWeeks }, (_, i) => i + 1).filter((w) => w !== week), ...(canGrow ? [newWeek] : [])]
  const [to, setTo] = useState(() => (week + 1 <= lengthWeeks ? week + 1 : canGrow ? newWeek : targets[0] ?? week))
  const [mode, setMode] = useState<DuplicateWeekMode>('replace')
  const [ownCopies, setOwnCopies] = useState(false)
  const busy = busyLabel !== null

  const sourceCount = weekDays(drafts, week).length
  const targetCount = to > lengthWeeks ? 0 : weekDays(drafts, to).length
  // An empty target has nothing to replace: both modes give the same days.
  const effectiveMode: DuplicateWeekMode = targetCount > 0 ? mode : 'append'
  const room = canAddDays(drafts, effectiveMode === 'replace' ? sourceCount - targetCount : sourceCount)
  const options = targets.map(String)
  // Own copies only mean something when the week holds a workout that still exists.
  const hasWorkouts = weekDays(drafts, week).some((d) => d.workout && !d.workout.deleted)

  return createPortal(
    <Sheet label={t('build:programs.duplicateWeekTitle', { n: week })} closeLabel={t('common:actions.close')} onClose={busy ? () => {} : onCancel}>
      <div className="mt-3 space-y-6" data-testid="duplicate-week-sheet">
        <div>
          <span className="mb-2 block text-[0.95rem] font-medium text-ink">{t('build:programs.to')}</span>
          <Pills
            label={t('build:programs.to')}
            options={options}
            value={String(to)}
            onChange={(v) => { if (!busy) setTo(Number(v)) }}
            render={(v) => (Number(v) === newWeek && canGrow ? t('build:programs.newWeek', { n: newWeek }) : v)}
          />
        </div>

        {targetCount > 0 ? (
          <div className="space-y-2">
            <p className="text-[0.95rem] text-ink">{t('build:programs.targetHasDays', { week: to, count: targetCount })}</p>
            <Segmented
              tone="inset"
              size="lg"
              label={t('build:programs.mode')}
              options={MODES}
              value={mode}
              onChange={setMode}
              disabled={busy}
              render={(m) => t(`build:programs.${m}`)}
            />
          </div>
        ) : null}

        {hasWorkouts ? (
          <div className="flex items-start gap-3">
            <input id="dup-week-own" type="checkbox" className="mt-[3px] h-4 w-4 shrink-0 cursor-pointer accent-accent" checked={ownCopies} disabled={busy} aria-describedby="dup-week-own-hint" onChange={(e) => setOwnCopies(e.target.checked)} />
            <div className="min-w-0">
              <label htmlFor="dup-week-own" className="block cursor-pointer text-[0.95rem] text-ink">{t('build:programs.ownCopies')}</label>
              <p id="dup-week-own-hint" className="text-[0.85rem] text-muted">{t('build:programs.ownCopiesHint', { week: to })}</p>
            </div>
          </div>
        ) : null}

        {error ? <p role="alert" className="text-[0.9rem] leading-[1.5] text-danger">{error}</p> : null}

        <div className="space-y-2">
          <button
            type="button"
            className={PRIMARY}
            disabled={!room || busy}
            aria-describedby={room ? undefined : 'dup-week-reason'}
            onClick={() => onConfirm({ to, mode: effectiveMode, ownCopies: hasWorkouts && ownCopies })}
          >
            {busyLabel ?? t('build:programs.confirm')}
          </button>
          {room ? null : <p id="dup-week-reason" className="text-[0.85rem] text-muted">{t('build:programs.tooMany', { max: PROGRAM_LIMITS.daysMax })}</p>}
          <button type="button" className={`${QUIET} w-full`} disabled={busy} onClick={onCancel}>{t('common:actions.cancel')}</button>
        </div>
      </div>
    </Sheet>,
    document.body,
  )
}

/**
 * Duplicera veckan as a flow (spec 2026-12-18 §8.4), shared by the phone grid and the studio's
 * outline: `open(week)` shows the sheet; confirming grows the program FIRST when the target is a
 * new week, then the copies go in as one structural change (the editor's days engine flushes the
 * meta before the days PUT, so the server already knows the new week).
 *
 * With own copies: every distinct live workout of the week is duplicated first, one call at a
 * time (`POST …/workouts/:id/duplicate`, the existing endpoint); the copies then replace the
 * workout refs of the new days. A failure stops the flow and changes NO day — the copies made so
 * far stay among the workouts (named "… (kopia)") and the sheet says so. The flow finishes on the
 * editor's LATEST drafts and callbacks (a save may have adopted ids meanwhile), and not at all
 * once the caller is gone.
 */
export function useDuplicateWeek({ orgId, drafts, lengthWeeks, onChange, onLengthWeeks, onDone }: {
  orgId: string
  drafts: DayDraft[]
  lengthWeeks: number
  onChange: (next: DayDraft[], opts?: { structural?: boolean }) => void
  onLengthWeeks: (n: number) => void
  /** After the copies went in: the target week (the studio opens it) and the days as they are now. */
  onDone?: (to: number, next: DayDraft[]) => void
}): { open: (week: number) => void; sheet: ReactNode } {
  const { t } = useTranslation(['build', 'common'])
  const [week, setWeek] = useState<number | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const duplicateWorkout = useDuplicateWorkout(orgId)
  const live = useRef({ drafts, lengthWeeks, onChange, onLengthWeeks, onDone })
  useLayoutEffect(() => { live.current = { drafts, lengthWeeks, onChange, onLengthWeeks, onDone } })
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  async function confirm(from: number, { to, mode, ownCopies }: DuplicateWeekChoice) {
    setError(null)
    let remap: ((w: DayWorkoutRef) => DayWorkoutRef) | undefined
    if (ownCopies) {
      const ids = [...new Set(weekDays(live.current.drafts, from).flatMap((d) => (d.workout && !d.workout.deleted ? [d.workout.id] : [])))]
      const copies = new Map<string, DayWorkoutRef>()
      for (const [i, id] of ids.entries()) {
        setProgress({ done: i + 1, total: ids.length })
        try {
          const w = await duplicateWorkout.mutateAsync(id)
          copies.set(id, { id: w.id, name: w.name, est_duration_min: w.est_duration_min, exercise_count: w.rows.length, deleted: false })
        } catch (err) {
          if (!mounted.current) return
          setProgress(null)
          const what = i > 0 ? t('build:programs.partialError', { done: i, total: ids.length }) : t('build:programs.copyFailed')
          setError(`${what} ${apiErrorText(err)}`)
          return
        }
        if (!mounted.current) return
      }
      setProgress(null)
      remap = (w) => copies.get(w.id) ?? w
    }
    const cur = live.current
    if (to > cur.lengthWeeks) cur.onLengthWeeks(to)
    const next = copyWeek(cur.drafts, from, to, mode, remap)
    cur.onChange(next, { structural: true })
    setWeek(null)
    cur.onDone?.(to, next)
  }

  const sheet = week !== null ? (
    <DuplicateWeekSheet
      week={week}
      lengthWeeks={lengthWeeks}
      drafts={drafts}
      onCancel={() => { setWeek(null); setError(null) }}
      onConfirm={(choice) => { void confirm(week, choice) }}
      busyLabel={progress ? t('build:programs.copying', progress) : null}
      error={error}
    />
  ) : null

  return {
    open: (w: number) => { setError(null); setWeek(w) },
    sheet,
  }
}
