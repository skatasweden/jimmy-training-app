import { Fragment, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Prescription, WorkoutBlock } from '@/hooks/useWorkouts'
import { useExerciseName } from '@/hooks/useExerciseName'
import { useOwnText } from '@/hooks/useOwnText'
import { breakAfterSlash } from '@/lib/text'
import { supersetWords } from '@/lib/superset'
import { formatLine, rowAsk } from '@/lib/wod'
import type { Variant } from '@/lib/variant'
import { ClockIcon } from '@/features/train/session/icons'

export interface BlockViewRow {
  position: number
  superset_group: string | null
  prescription: Prescription
  exercise: { id?: string; name: string } | null
}

interface LineProps<R> {
  row: R
  /** `rounds` = in which rounds of a superset it is done, when not in all. */
  ask: { target: string; load: string | null; effort?: string; rounds?: string | null }
  onOpen?: (row: R) => void
  under?: (row: R) => ReactNode
  picture?: (row: R) => ReactNode
}

/** One movement: "**21-15-9** Thruster · 43/30 kg · RPE 8", its cue under it. */
function BlockLine<R extends BlockViewRow>({ row, ask, onOpen, under, picture }: LineProps<R>) {
  const exName = useExerciseName()
  const own = useOwnText()
  const more = [ask.load, ask.effort, ask.rounds].filter(Boolean).join(' · ')
  const cue = row.prescription.notes ? own.text(row.prescription.notes, row.prescription.notes_translations) : null
  const words = (
    <>
      <span className="font-semibold tabular-nums">{ask.target}</span> <span>{breakAfterSlash(exName(row.exercise))}</span>
      {more ? <span className="tabular-nums text-muted"> · {more}</span> : null}
    </>
  )
  return (
    <li data-testid="block-line">
      {onOpen
        ? (
          <button type="button" onClick={() => onOpen(row)} aria-haspopup="dialog" className="-mx-2 flex min-h-[52px] w-[calc(100%+1rem)] items-center gap-3 rounded-control px-2 py-1.5 text-left active:bg-paper [touch-action:manipulation]">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <span className="block font-display text-[1.25rem] leading-[1.25] text-ink">{words}</span>
              {cue ? <span className="mt-0.5 block whitespace-pre-line text-[0.88rem] leading-[1.45] text-muted">{cue}</span> : null}
            </span>
            {picture?.(row)}
          </button>
        )
        : <p className="py-1 text-[1rem] leading-[1.4] text-ink [overflow-wrap:anywhere]">{words}</p>}
      {cue && !onOpen ? <p className="-mt-0.5 pb-1.5 text-[0.88rem] leading-[1.45] text-muted whitespace-pre-line">{cue}</p> : null}
      {under?.(row)}
    </li>
  )
}

/**
 * The movements of a block with a format, the way a gym's whiteboard writes them: "21-15-9
 * Thruster · 43/30 kg", one line each, with what is done once before and after the rounds said.
 * `onOpen` makes each line a large button (the session: the exercise's film), with `picture` at its
 * right; `under` adds something below one.
 */
export function BlockLines<R extends BlockViewRow>({ rows, variant = null, onOpen, under, picture }: { rows: readonly R[]; variant?: Variant | null } & Pick<LineProps<R>, 'onOpen' | 'under' | 'picture'>) {
  const { t } = useTranslation(['workouts'])
  const start = rows.filter((r) => r.prescription.once === 'start')
  const body = rows.filter((r) => !r.prescription.once)
  const end = rows.filter((r) => r.prescription.once === 'end')
  const part = (list: readonly R[], label: string | null) => list.length === 0 ? null : (
    <>
      {label ? <li className="pt-1.5 text-[0.82rem] font-medium text-faint">{label}</li> : null}
      {list.map((row) => <BlockLine key={row.position} row={row} ask={rowAsk(row.prescription, t as never, variant)} onOpen={onOpen} under={under} picture={picture} />)}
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

interface BlockViewProps<R> {
  /** null = an ordinary superset. */
  format: WorkoutBlock | null
  rows: readonly R[]
  variant?: Variant | null
  /** Nothing comes after the block in the workout, so its last round has no rest (a superset). */
  last?: boolean
  under?: (row: R) => ReactNode
  children?: ReactNode
}

/** An ordinary superset to read: "Superset · 3 varv", the exercises in order with what comes between them, and the rest after the round. */
function SupersetView<R extends BlockViewRow>({ rows, variant, last, under, children }: Omit<BlockViewProps<R>, 'format'>) {
  const { t } = useTranslation(['workouts'])
  const words = supersetWords(rows, t as never, { variant, last })
  const rest = (text: string | null) => (text ? <li className="py-0.5 text-[0.88rem] leading-[1.4] tabular-nums text-muted" data-testid="block-rest">{text}</li> : null)
  return (
    <div className="space-y-2" data-testid="block-view">
      <p className="font-display text-[1.05rem] font-semibold leading-[1.25] text-ink">{words.title}</p>
      {children}
      <ul className="m-0 list-none p-0" data-testid="block-lines">
        {words.lines.map((line) => (
          <Fragment key={line.row.position}>
            <BlockLine row={line.row} ask={line} under={under} />
            {rest(line.then)}
          </Fragment>
        ))}
        {rest(words.after)}
      </ul>
    </div>
  )
}

/**
 * A whole block to read — one with a clock: its format in one line, the movements, then the goal and
 * the versions; an ordinary superset (`format` null): one group with its rounds and rests.
 * `children` = what came of it (a result).
 */
export function BlockView<R extends BlockViewRow>({ format, rows, variant = null, last, under, children }: BlockViewProps<R>) {
  const { t } = useTranslation(['workouts'])
  if (!format) return <SupersetView rows={rows} variant={variant} last={last} under={under}>{children}</SupersetView>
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
