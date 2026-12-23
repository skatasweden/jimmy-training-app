import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BLOCK_FORMATS, BLOCK_LIMITS, WORKOUT_LIMITS, type BlockFormat, type WorkoutBlock, type WorkoutBlocks } from '@/hooks/useWorkouts'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { NumberInput } from '@/components/ui/NumberInput'
import { Pills } from '@/components/ui/Pills'
import { SoftCard } from '@/components/soft/SoftCard'
import { QUIET } from '@/components/soft/soft'
import { ClockIcon } from '@/features/train/session/icons'
import { useExerciseName } from '@/hooks/useExerciseName'
import { formatNumber } from '@/lib/number'
import { prescriptionFromDraft, withSetCount, type RowDraft } from '@/lib/prescription'
import { parseNum } from '@/lib/session'
import { withOwnSets, withoutRest, withRestsOf, withRounds, withStartRests } from '@/lib/superset'
import { blockLetter, formatLine } from '@/lib/wod'
import { SectionHead } from '../ui'

type Choice = 'none' | BlockFormat
const CHOICES: readonly Choice[] = ['none', ...BLOCK_FORMATS]
/** What a freshly chosen format starts on, so the block works the moment it is picked. */
const START: Record<BlockFormat, Partial<WorkoutBlock>> = { for_time: {}, amrap: { duration_s: 720 }, emom: { every_s: 60 } }

/** The blocks whose letter a row still has — what may be saved with the rows. */
export function blocksInUse(blocks: WorkoutBlocks, drafts: readonly RowDraft[]): WorkoutBlocks {
  const letters = new Set(drafts.map((d) => blockLetter(d.superset_group)))
  return Object.fromEntries(Object.entries(blocks).filter(([letter]) => letters.has(letter)))
}

/**
 * "Klocka" under the workout's exercises: which blocks have ONE clock around them, and how it runs
 * (for time, AMRAP, EMOM — server/workout/blocks.ts). A block is the rows that share a superset
 * letter; a workout without letters gets one button that makes a block of all of it. The rounds are
 * the rows' sets, so "Varv" here is the number of sets of every row in the block.
 */
export function BlockFormats({ drafts, blocks, onChange }: {
  drafts: RowDraft[]
  blocks: WorkoutBlocks
  onChange: (blocks: WorkoutBlocks, drafts?: RowDraft[]) => void
}) {
  const { t } = useTranslation(['workouts'])
  /** The rows of a block as they were when they got their clock, by letter: "Vanliga set" gives their rests back. */
  const before = useRef<Record<string, RowDraft[]>>({})
  if (drafts.length === 0) return null
  const letters = [...new Set(drafts.map((d) => blockLetter(d.superset_group)).filter((l): l is string => !!l))]

  return (
    <section className="space-y-3" aria-labelledby="woClock">
      <SectionHead id="woClock" title={t('wod.builder.title')} />
      {letters.length === 0 ? (
        <SoftCard>
          <p className="text-[0.95rem] leading-[1.6] text-muted">{t('wod.builder.hint')}</p>
          <button
            type="button" className={`${QUIET} mt-4 w-full`} data-testid="block-make"
            onClick={() => {
              before.current.A = drafts
              onChange({ ...blocks, A: { format: 'for_time' } }, drafts.map((d) => ({ ...withoutRest(d), superset_group: 'A' })))
            }}
          >
            <ClockIcon size={18} />{t('wod.builder.make')}
          </button>
        </SoftCard>
      ) : letters.map((letter) => (
        <BlockCard key={letter} letter={letter} drafts={drafts} block={blocks[letter] ?? null} before={before.current[letter] ?? []} onChange={(next, rows) => {
          if (!next) delete before.current[letter]
          else if (!blocks[letter]) before.current[letter] = drafts.filter((d) => blockLetter(d.superset_group) === letter)
          const { [letter]: _old, ...others } = blocks
          onChange(next ? { ...others, [letter]: next } : others, rows)
        }} />
      ))}
    </section>
  )
}

function BlockCard({ letter, drafts, block, before, onChange }: { letter: string; drafts: RowDraft[]; block: WorkoutBlock | null; before: RowDraft[]; onChange: (block: WorkoutBlock | null, drafts?: RowDraft[]) => void }) {
  const exName = useExerciseName()
  const { t } = useTranslation(['workouts'])
  const mine = drafts.filter((d) => blockLetter(d.superset_group) === letter)
  // rows every round goes through and that the builder may give another number of sets
  const everyRound = mine.filter((d) => !d.once)
  const editable = everyRound.length > 0 && everyRound.every((d) => d.uniform && !d.raw)
  const rows = mine.map((d) => ({ superset_group: d.superset_group, prescription: prescriptionFromDraft(d) }))

  // an EMOM has no buy-in or finisher: the server refuses one with a row that is done once
  const choices = mine.some((d) => d.once) ? CHOICES.filter((c) => c !== 'emom') : CHOICES

  const withSets = (n: number) => drafts.map((d) => (everyRound.some((r) => r.key === d.key) ? withSetCount(d, n) : d))
  const withMine = (rows: RowDraft[]) => drafts.map((d) => rows.find((r) => r.key === d.key) ?? d)
  function pick(choice: Choice) {
    // "Lägg en klocka runt övningen", and then not: the letter goes
    if (choice === 'none' && !block && mine.length === 1) return onChange(null, withMine([{ ...mine[0], superset_group: '' }]))
    if (choice === (block?.format ?? 'none')) return
    const rows = block?.format === 'amrap' ? mine.map(withOwnSets) : mine
    if (choice === 'none') {
      // the clock decided the rest: without it the rows have the rests they had before it, unless the
      // block got one of its own or other exercises — then they need rests to start from
      const between = block && block.format !== 'amrap' ? block.rest_s : undefined
      const same = !between && before.length === rows.length && before.every((b, i) => b.key === rows[i].key)
      const rested = same
        ? rows.map((d, i) => ({ ...withRestsOf(d, before[i]), superset_group: before[i].superset_group }))
        : between ? withStartRests(rows.map(withoutRest), String(between)) : withStartRests(rows)
      onChange(null, withMine(rested.length > 1 ? rested : rested.map((d) => ({ ...d, superset_group: '' }))))
      return
    }
    // what is not about the clock follows along to the new format
    const kept = { ...(block?.goal ? { goal: block.goal } : {}), ...(block?.goal_translations ? { goal_translations: block.goal_translations } : {}), ...(block?.effort_percent ? { effort_percent: block.effort_percent } : {}), ...(block?.versions ? { versions: block.versions } : {}) }
    // a rest on a row is never played inside a clock, and an AMRAP's rows are ONE round — the same set three times over would only be three rounds in a row
    onChange({ format: choice, ...START[choice], ...kept }, withMine(rows.map(withoutRest).map((d) => (choice === 'amrap' ? withRounds(d, editable ? 1 : d.set_count) : d))))
  }
  function set(patch: Partial<WorkoutBlock>) {
    if (!block) return
    onChange(Object.fromEntries(Object.entries({ ...block, ...patch }).filter(([, v]) => v !== undefined)) as unknown as WorkoutBlock)
  }
  const id = (k: string) => `block-${letter}-${k}`
  const minutes = (key: 'time_cap_s' | 'duration_s', label: string, required: boolean) => (
    <Field label={label} htmlFor={id(key)}>
      <Amount id={id(key)} value={block?.[key] ? block[key]! / 60 : null} decimal onCommit={(n) => { if (n !== null || !required) set({ [key]: n === null ? undefined : clamp(n * 60, 5, BLOCK_LIMITS.clockSMax) }) }} />
    </Field>
  )

  return (
    <SoftCard className="space-y-5" data-testid={`block-card-${letter}`}>
      <div>
        <p className="font-display text-[1.08rem] leading-[1.2] text-ink">{t('wod.builder.block', { letter })}</p>
        <p className="mt-1 text-[0.88rem] leading-[1.4] text-muted [overflow-wrap:anywhere]">{mine.map((d) => (d.exercise ? exName({ id: d.exercise_id, name: d.exercise.name }) : '—')).join(' · ')}</p>
        {block ? <p className="mt-2 text-[0.95rem] font-medium text-accent" data-testid={`block-line-${letter}`}>{formatLine(block, rows, t as never)}</p> : null}
      </div>
      <Pills<Choice> options={choices} value={block?.format ?? 'none'} onChange={pick} label={t('wod.builder.format')} render={(c) => t(`wod.builder.${c}`)} />
      {block ? (
        <>
          <p className="text-[0.9rem] leading-[1.5] text-muted">{t(`wod.explain.${block.format}`)}</p>
          <div className="grid grid-cols-2 gap-x-4 gap-y-4">
            {block.format === 'amrap' ? minutes('duration_s', t('wod.builder.duration'), true) : null}
            {block.format === 'emom' ? (
              <Field label={t('wod.builder.every')} htmlFor={id('every')}>
                <Amount id={id('every')} value={block.every_s ?? 60} onCommit={(n) => { if (n !== null) set({ every_s: clamp(n, 5, BLOCK_LIMITS.clockSMax) }) }} />
              </Field>
            ) : null}
            {block.format !== 'amrap' && editable ? (
              <Field label={t('wod.builder.rounds')} htmlFor={id('rounds')}>
                <Amount id={id('rounds')} value={Math.max(...everyRound.map((d) => d.set_count))} onCommit={(n) => { if (n !== null && n >= 1) onChange(block, withSets(clamp(n, 1, WORKOUT_LIMITS.setsMax))) }} />
              </Field>
            ) : null}
            {block.format === 'for_time' ? minutes('time_cap_s', t('wod.builder.cap'), false) : null}
            {block.format === 'amrap' ? (
              <Field label={t('wod.builder.windows')} htmlFor={id('windows')}>
                <Amount id={id('windows')} value={block.windows ?? 1} onCommit={(n) => set(n !== null && n > 1 ? { windows: clamp(n, 2, BLOCK_LIMITS.windowsMax) } : { windows: undefined, rest_s: undefined })} />
              </Field>
            ) : null}
            {block.format !== 'amrap' || (block.windows ?? 1) > 1 ? (
              <Field label={t(block.format === 'amrap' ? 'wod.builder.restBetween' : 'wod.builder.rest')} htmlFor={id('rest')}>
                <Amount id={id('rest')} value={block.rest_s ?? null} onCommit={(n) => set({ rest_s: n ? clamp(n, 0, WORKOUT_LIMITS.restSMax) : undefined })} />
              </Field>
            ) : null}
          </div>
          {block.format === 'emom' && everyRound.length > 1 ? (
            <label className="flex min-h-[44px] items-center gap-3 text-[0.95rem] text-ink">
              <input type="checkbox" className="h-5 w-5 accent-accent" checked={!!block.alternate} onChange={(e) => set({ alternate: e.target.checked || undefined })} />
              {t('wod.builder.alternate')}
            </label>
          ) : null}
          <Field label={t('wod.builder.goal')} htmlFor={id('goal')} hint={t('wod.builder.goalHint')}>
            <Input id={id('goal')} maxLength={BLOCK_LIMITS.goalMax} value={block.goal ?? ''} onChange={(e) => set({ goal: e.target.value || undefined, goal_translations: undefined })} />
          </Field>
        </>
      ) : null}
    </SoftCard>
  )
}

const clamp = (n: number, min: number, max: number) => Math.round(Math.min(max, Math.max(min, n)))

/** A number that may be empty while it is typed; every readable value is handed on (null = empty). */
function Amount({ id, value, onCommit, decimal = false }: { id: string; value: number | null; onCommit: (n: number | null) => void; decimal?: boolean }) {
  const [typed, setTyped] = useState<string | null>(null)
  const show = value === null ? '' : formatNumber(value, 'sv')
  return (
    <NumberInput
      id={id} mode={decimal ? 'decimal' : 'numeric'} maxLength={6} value={typed ?? show}
      onChange={(e) => { setTyped(e.target.value); onCommit(parseNum(e.target.value)) }} onBlur={() => setTyped(null)}
    />
  )
}
