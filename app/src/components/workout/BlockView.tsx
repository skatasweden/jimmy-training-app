import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Prescription, WorkoutBlock } from '@/hooks/useWorkouts'
import { useExerciseName } from '@/hooks/useExerciseName'
import { useOwnText } from '@/hooks/useOwnText'
import { breakAfterSlash } from '@/lib/text'
import { formatLine, rowAsk } from '@/lib/wod'
import type { Variant } from '@/lib/variant'
import { ClockIcon } from '@/features/train/session/icons'

export interface BlockViewRow {
  position: number
  superset_group: string | null
  prescription: Prescription
  exercise: { id?: string; name: string } | null
}

/**
 * The movements of a block with a format, the way a gym's whiteboard writes them: "21-15-9
 * Thruster · 43/30 kg", one line each, with what is done once before and after the rounds said.
 * `onOpen` makes each line a button (the session's technique sheet); `under` adds something below one.
 */
export function BlockLines<R extends BlockViewRow>({ rows, variant = null, onOpen, under }: { rows: readonly R[]; variant?: Variant | null; onOpen?: (row: R) => void; under?: (row: R) => ReactNode }) {
  const exName = useExerciseName()
  const own = useOwnText()
  const { t } = useTranslation(['workouts'])
  const start = rows.filter((r) => r.prescription.once === 'start')
  const body = rows.filter((r) => !r.prescription.once)
  const end = rows.filter((r) => r.prescription.once === 'end')
  const line = (row: R) => {
    const ask = rowAsk(row.prescription, t as never, variant)
    const words = (
      <>
        <span className="font-semibold tabular-nums">{ask.target}</span> <span>{breakAfterSlash(exName(row.exercise))}</span>
        {ask.load ? <span className="tabular-nums text-muted"> · {ask.load}</span> : null}
      </>
    )
    return (
      <li key={row.position} data-testid="block-line">
        {onOpen
          ? <button type="button" onClick={() => onOpen(row)} className="flex min-h-[44px] w-full items-center text-left text-[1.02rem] leading-[1.35] text-ink active:opacity-60 [touch-action:manipulation]"><span className="min-w-0 [overflow-wrap:anywhere]">{words}</span></button>
          : <p className="py-1 text-[1rem] leading-[1.4] text-ink [overflow-wrap:anywhere]">{words}</p>}
        {row.prescription.notes ? <p className="-mt-0.5 pb-1.5 text-[0.88rem] leading-[1.45] text-muted whitespace-pre-line">{own.text(row.prescription.notes, row.prescription.notes_translations)}</p> : null}
        {under?.(row)}
      </li>
    )
  }
  const part = (list: readonly R[], label: string | null) => list.length === 0 ? null : (
    <>
      {label ? <li className="pt-1.5 text-[0.82rem] font-medium text-faint">{label}</li> : null}
      {list.map(line)}
    </>
  )
  const marked = start.length > 0 || end.length > 0
  return (
    <ul className="m-0 list-none p-0" data-testid="block-lines">
      {part(start, t('workouts:wod.onceStart'))}
      {part(body, marked ? t('workouts:wod.body') : null)}
      {part(end, t('workouts:wod.onceEnd'))}
    </ul>
  )
}

/** What to aim for and how hard: "Mål: under 10 min · Ansträngning ca 90 %". */
export function BlockAim({ format }: { format: WorkoutBlock }) {
  const own = useOwnText()
  const { t } = useTranslation(['workouts'])
  if (!format.goal && !format.effort_percent) return null
  return (
    <p className="text-[0.92rem] leading-[1.5] text-ink">
      {[format.goal ? t('workouts:wod.goal', { text: own.text(format.goal, format.goal_translations) }) : null, format.effort_percent ? t('workouts:wod.effort', { n: format.effort_percent }) : null].filter(Boolean).join(' · ')}
    </p>
  )
}

/** The other ways to do it: "Skalad: 16/12 kg …", a line each. */
export function BlockVersions({ format }: { format: WorkoutBlock }) {
  const own = useOwnText()
  const { t } = useTranslation(['workouts'])
  if (!format.versions?.length) return null
  return (
    <dl className="m-0 space-y-1.5">
      {format.versions.map((v) => (
        <div key={v.level} className="text-[0.92rem] leading-[1.5]">
          <dt className="inline font-semibold text-ink">{t(`workouts:wod.level.${v.level}`)}: </dt>
          <dd className="m-0 inline whitespace-pre-line text-muted">{own.text(v.text, v.text_translations)}</dd>
        </div>
      ))}
    </dl>
  )
}

/** A whole block to read: its format in one line, the movements, then the goal and the versions — `children` = what came of it (a result). */
export function BlockView<R extends BlockViewRow>({ format, rows, variant = null, under, children }: { format: WorkoutBlock; rows: readonly R[]; variant?: Variant | null; under?: (row: R) => ReactNode; children?: ReactNode }) {
  const { t } = useTranslation(['workouts'])
  return (
    <div className="space-y-2" data-testid="block-view">
      <p className="flex items-center gap-2 font-display text-[1.05rem] font-semibold leading-[1.25] text-ink">
        <ClockIcon size={18} className="shrink-0 text-accent" /><span className="min-w-0">{formatLine(format, rows, t as never)}</span>
      </p>
      {children}
      <BlockLines rows={rows} variant={variant} under={under} />
      <BlockAim format={format} />
      <BlockVersions format={format} />
    </div>
  )
}
