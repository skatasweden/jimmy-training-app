import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LOAD_KINDS, WORKOUT_LIMITS, ZONE_LEVELS, levelOfZone, type LoadKind, type ZoneLevel } from '@/hooks/useWorkouts'
import { TARGET_KINDS, VALUE_LOAD_KINDS, draftProblem, fmtSetLoad, fmtTarget, rewriteDraft, sameRest, withSetCount, zoneOfDraft, type DraftProblem, type RowDraft, type SetDraft, type TargetKind } from '@/lib/prescription'
import { Button } from '@/components/ui/Button'
import { Pills } from '@/components/ui/Pills'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { NumberInput } from '@/components/ui/NumberInput'
import { Segmented } from '@/components/ui/Segmented'
import { Textarea } from '@/components/ui/Textarea'

/** Where the row's rest goes: after each of its sets, before the next exercise of the superset, after the round — or nowhere, the block's clock decides. */
export type RestPlace = 'set' | 'between' | 'round' | 'clock'
export interface RowRest {
  place: RestPlace
  /** What the session plays after each set (lib/superset.ts playedRests). */
  played: ReadonlyArray<number | null>
  /** The row's last set ends the workout: nothing rests after it. */
  final: boolean
  /** The row has a set in every round of its block: its last rest is the one after the block. */
  everyRound: boolean
}

/** The field each problem of a set belongs to (lib/prescription.ts draftProblem). */
const FIELD_OF: Record<string, keyof SetDraft> = { targetRequired: 'value', targetTooHigh: 'value', rangeInvalid: 'max', loadInvalid: 'load', rpeInvalid: 'rpe', rirInvalid: 'rir' }

/**
 * Inline prescription editor for ONE builder row (DESIGN_SYSTEM: builders are rows with inline
 * editors, no modals). One target kind + one load kind per row; N sets, either uniform (one
 * template line) or varied per set (one line per set — values only). Everything is a string
 * while typing; `lib/prescription.ts` parses on save. A `zone` load is not typed: each set picks
 * one of the five level chips (a zone always has a level — the first one chosen is "Lätt").
 *
 * A row whose sets do not share one target kind and one load kind (`draft.raw`, e.g. written
 * through the API) has no editor: it shows its sets as they are stored and is saved untouched,
 * until the coach starts it over from its first set.
 *
 * A note and a load in words may carry translations (written through the API): they stay while the
 * text does, and go when it is changed — a translation of the old words would be wrong.
 *
 * A value the server would refuse is said at its field; nothing of the workout is saved until it is right.
 */
export function PrescriptionEditor({ draft, onChange, rest }: { draft: RowDraft; onChange: (d: RowDraft) => void; rest: RowRest }) {
  const { t } = useTranslation('workouts')
  const problem = draftProblem(draft)
  const restFields = <RestFields draft={draft} onChange={onChange} rest={rest} problem={problem} />
  if (draft.raw) return <StoredPrescription draft={draft} onChange={onChange}>{restFields}</StoredPrescription>
  const error = problem ? t(`errors.${problem.key}`) : null
  const errorOf = (key: string) => (problem?.key === key ? error : null)
  const id = (suffix: string) => `row-${draft.key}-${suffix}`
  const set = <K extends keyof RowDraft>(k: K, v: RowDraft[K]) => onChange({ ...draft, [k]: v })
  const hasLoadValue = VALUE_LOAD_KINDS.includes(draft.load_kind)
  // A zone already says how hard, so its lines stay short: RPE and RIR are shown for a zone row only when it carries one (written through the API) — never hidden while they hold a value.
  const zone = draft.load_kind === 'zone'
  const showRpe = draft.load_kind !== 'rpe' && (!zone || draft.sets.some((s) => s.rpe.trim() !== ''))
  const showRir = draft.load_kind !== 'rir' && (!zone || draft.sets.some((s) => s.rir.trim() !== ''))

  function setCount(raw: string) {
    const next = withSetCount(draft, Math.max(0, Math.min(WORKOUT_LIMITS.setsMax, Math.round(Number(raw) || 0))))
    // the last set had no rest because nothing came after it: now a set does, so it rests as the one before it
    const old = draft.set_rests ?? []
    const like = [...old].reverse().find((r) => r.trim())
    const fill = like && next.set_count > old.length && !old[old.length - 1].trim() && !draft.rest_s.trim() && (rest.place === 'set' || rest.place === 'round')
    onChange(fill ? { ...next, set_rests: next.set_rests!.map((r, i) => (i >= old.length - 1 ? like : r)) } : next)
  }
  /** Another kind of load: the old number means nothing in it ("80" is no RPE). An RPE or RIR that becomes the load moves there with its number. */
  function setLoadKind(k: LoadKind) {
    if (k === draft.load_kind) return
    onChange({ ...draft, load_kind: k, sets: draft.sets.map((s) => ({ ...s, load: k === 'rpe' ? s.rpe : k === 'rir' ? s.rir : '', ...(k === 'rpe' ? { rpe: '' } : k === 'rir' ? { rir: '' } : {}) })) })
  }
  function patchSet(i: number, patch: Partial<SetDraft>) {
    const sets = draft.sets.map((s, idx) => (idx === i ? { ...s, ...patch } : s))
    onChange({ ...draft, sets })
  }

  const targetLabel = t(`target.${draft.target_kind}`)

  return (
    <div className="space-y-5 pt-2" data-testid={`prescription-${draft.key}`}>
      <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
        <Field label={t('rows.setCount')} htmlFor={id('sets')} error={errorOf('setsRequired')}>
          <NumberInput id={id('sets')} mode="numeric" widthClass="w-[88px]" maxLength={2} invalid={!!errorOf('setsRequired')} value={draft.set_count ? String(draft.set_count) : ''} onChange={(e) => setCount(e.target.value)} />
        </Field>
        <div className="space-y-2">
          <p className="text-[0.95rem] font-medium text-ink">{t('rows.target')}</p>
          <Pills<TargetKind> options={TARGET_KINDS} value={draft.target_kind} onChange={(k) => set('target_kind', k)} label={t('rows.target')} render={(k) => t(`target.${k}`)} />
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-[0.95rem] font-medium text-ink">{t('rows.load')}</p>
        <Pills<LoadKind> options={LOAD_KINDS} value={draft.load_kind} onChange={setLoadKind} label={t('rows.load')} render={(k) => t(`load.${k}`)} />
        {draft.load_kind === 'percent_rm' ? (
          <div className="pt-2">
            <Field label={t('rows.rmReps')} htmlFor={id('rm')} error={errorOf('rmInvalid')}>
              <NumberInput invalid={!!errorOf('rmInvalid')} id={id('rm')} mode="numeric" widthClass="w-[88px]" maxLength={2} value={draft.rm_reps} onChange={(e) => set('rm_reps', e.target.value)} />
            </Field>
          </div>
        ) : null}
        {draft.load_kind === 'free' ? (
          <div className="pt-2 max-w-[360px]">
            <Field label={t('rows.loadText')} htmlFor={id('free')}>
              <Input id={id('free')} maxLength={80} value={draft.load_text} onChange={(e) => onChange({ ...draft, load_text: e.target.value, load_text_translations: undefined })} />
            </Field>
          </div>
        ) : null}
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-4">
          <p className="text-[0.95rem] font-medium text-ink">{t('rows.sets')}</p>
          <Segmented<'uniform' | 'varied'>
            tone="inset"
            options={['uniform', 'varied']}
            value={draft.uniform ? 'uniform' : 'varied'}
            onChange={(m) => {
              if (m === 'varied') {
                // expand the template into per-set lines
                const tpl = draft.sets[0] ?? { value: '', max: '', load: '', rpe: '', rir: '' }
                onChange({ ...draft, uniform: false, sets: Array.from({ length: Math.max(draft.set_count, 1) }, (_, i) => ({ ...(draft.sets[i] ?? tpl) })) })
              } else onChange({ ...draft, uniform: true })
            }}
            label={t('rows.sets')}
            render={(m) => t(`rows.${m}`)}
          />
        </div>
        {(draft.uniform ? [0] : Array.from({ length: Math.max(draft.set_count, 1) }, (_, i) => i)).map((i) => {
          const s = draft.sets[i] ?? { value: '', max: '', load: '', rpe: '', rir: '' }
          const wrong = problem?.set === i ? FIELD_OF[problem.key] : undefined
          return (
            <div key={i} className="flex flex-wrap items-end gap-3">
              {!draft.uniform ? <span className="font-mono text-[0.75rem] uppercase tracking-[0.12em] text-faint w-[52px] pb-3">{t('rows.setN', { n: i + 1 })}</span> : null}
              <Field label={draft.target_kind === 'reps_range' ? `${targetLabel} · ${t('target.min')}` : targetLabel} htmlFor={id(`v${i}`)}>
                <NumberInput id={id(`v${i}`)} mode="numeric" widthClass="w-[96px]" maxLength={7} value={s.value} onChange={(e) => patchSet(i, { value: e.target.value })} invalid={wrong === 'value'} />
              </Field>
              {draft.target_kind === 'reps_range' ? (
                <Field label={t('target.max')} htmlFor={id(`m${i}`)}>
                  <NumberInput id={id(`m${i}`)} mode="numeric" widthClass="w-[96px]" maxLength={3} value={s.max} onChange={(e) => patchSet(i, { max: e.target.value })} invalid={wrong === 'max'} />
                </Field>
              ) : null}
              {hasLoadValue ? (
                <Field label={t(`load.${draft.load_kind}`)} htmlFor={id(`l${i}`)}>
                  <NumberInput id={id(`l${i}`)} mode="decimal" widthClass="w-[110px]" maxLength={7} value={s.load} onChange={(e) => patchSet(i, { load: e.target.value })} invalid={wrong === 'load'} />
                </Field>
              ) : null}
              {zone ? (
                <div data-testid={`zone-${i}`}>
                  <p className="mb-2 block text-[0.95rem] font-medium text-ink">{t('rows.zoneLevel')}</p>
                  <Pills<ZoneLevel>
                    options={ZONE_LEVELS} value={levelOfZone(zoneOfDraft(s.load))}
                    onChange={(level) => patchSet(i, { load: String(ZONE_LEVELS.indexOf(level) + 1) })}
                    label={draft.uniform ? t('rows.zoneLevel') : `${t('rows.zoneLevel')} · ${t('rows.setN', { n: i + 1 })}`}
                    render={(level) => t(`zone.${level}`)}
                  />
                </div>
              ) : null}
              {showRpe ? (
                <Field label={t('rows.rpe')} htmlFor={id(`rpe${i}`)}>
                  <NumberInput id={id(`rpe${i}`)} mode="decimal" widthClass="w-[80px]" maxLength={4} value={s.rpe} onChange={(e) => patchSet(i, { rpe: e.target.value })} invalid={wrong === 'rpe'} />
                </Field>
              ) : null}
              {showRir ? (
                <Field label={t('rows.rir')} htmlFor={id(`rir${i}`)}>
                  <NumberInput id={id(`rir${i}`)} mode="numeric" widthClass="w-[80px]" maxLength={2} value={s.rir} onChange={(e) => patchSet(i, { rir: e.target.value })} invalid={wrong === 'rir'} />
                </Field>
              ) : null}
              {wrong ? <p role="alert" className="w-full text-[0.85rem] text-danger">{error}</p> : null}
            </div>
          )
        })}
      </div>

      {restFields}

      <div className="grid gap-5 md:grid-cols-[160px_1fr]">
        <Field label={t('rows.tempo')} htmlFor={id('tempo')} hint={t('rows.tempoHint')} error={errorOf('tempoInvalid')}>
          <Input id={id('tempo')} invalid={!!errorOf('tempoInvalid')} maxLength={WORKOUT_LIMITS.tempoMax} value={draft.tempo} onChange={(e) => set('tempo', e.target.value)} className="font-mono" />
        </Field>
        <Field label={t('rows.notes')} htmlFor={id('notes')} hint={t('rows.notesHint')}>
          <Textarea id={id('notes')} rows={2} maxLength={WORKOUT_LIMITS.notesMax} value={draft.notes} onChange={(e) => onChange({ ...draft, notes: e.target.value, notes_translations: undefined })} />
        </Field>
      </div>
    </div>
  )
}

/**
 * The rest of a row: one value for all its sets, or one field per set ("Olika vila per set" — in a
 * superset per round). A field always shows what the session will play: a set without a rest of its
 * own shows the one it gets, and typing gives it its own.
 */
function RestFields({ draft, onChange, rest: { place, played, final, everyRound }, problem }: { draft: RowDraft; onChange: (d: RowDraft) => void; rest: RowRest; problem: DraftProblem | null }) {
  const { t } = useTranslation('workouts')
  if (place === 'clock') return <p className="text-[0.9rem] text-muted">{t('rows.restClock')}</p>
  const id = `row-${draft.key}-rest`
  const label = t(place === 'between' ? 'rows.restNext' : place === 'round' ? 'rows.restRound' : 'rows.rest')
  const perSet = place === 'set' ? 'rows.restPerSet' : 'rows.restPerRound'
  const wrong = problem?.key === 'restInvalid'
  if (final && draft.set_count === 1 && !wrong) return null // one set, and the workout is over
  const count = draft.set_count - (final ? 1 : 0)
  const varied = !!draft.rests_varied && count > 0
  const forAll = (rest_s: string) => onChange({ ...draft, rest_s, set_rests: undefined, rests_varied: undefined })
  const own = Array.from({ length: Math.max(draft.set_count, draft.set_rests?.length ?? 0) }, (_, i) => draft.set_rests?.[i] ?? '')

  return (
    <div className="space-y-3" data-testid={`rest-${draft.key}`}>
      {varied ? <p className="text-[0.95rem] font-medium text-ink">{label}</p> : <label htmlFor={id} className="block text-[0.95rem] font-medium text-ink">{label}</label>}
      {count > 1 || varied ? (
        <Segmented<'same' | 'varied'>
          tone="inset"
          options={['same', 'varied']}
          value={varied ? 'varied' : 'same'}
          onChange={(m) => (m === 'varied' ? onChange({ ...draft, rests_varied: true, set_rests: own }) : varied ? forAll(sameRest(draft) || (own.find((r) => r.trim()) ?? '')) : undefined)}
          label={`${t('rows.restSame')} / ${t(perSet)}`}
          render={(m) => t(m === 'same' ? 'rows.restSame' : perSet)}
        />
      ) : null}
      {varied ? (
        <div className="flex flex-wrap gap-3">
          {Array.from({ length: count }, (_, i) => (
            <Field key={i} label={t(place === 'set' ? 'rows.setN' : 'rows.roundN', { n: i + 1 })} htmlFor={`${id}${i}`}>
              <RestInput
                id={`${id}${i}`} value={own[i] || String(played[i] ?? '')} invalid={wrong && (problem.set ?? i) === i}
                onChange={(v) => onChange({ ...draft, set_rests: own.map((r, k) => (k === i ? v : r)) })}
              />
            </Field>
          ))}
        </div>
      ) : <RestInput id={id} value={sameRest(draft) || String(played[0] ?? '')} onChange={forAll} invalid={wrong} />}
      {wrong ? <p role="alert" className="text-[0.85rem] text-danger">{t('errors.restInvalid')}</p> : null}
      {varied && !final && everyRound && place !== 'between' ? <p className="text-[0.85rem] text-muted">{t('rows.restLast')}</p> : null}
    </div>
  )
}

/** Seconds of rest: empty while it is typed over, and back on what is really played when it is left empty. */
function RestInput({ id, value, onChange, invalid }: { id: string; value: string; onChange: (v: string) => void; invalid: boolean }) {
  const [typed, setTyped] = useState<string | null>(null)
  return <NumberInput id={id} mode="numeric" widthClass="w-[88px]" maxLength={4} value={typed ?? value} onChange={(e) => { setTyped(e.target.value); onChange(e.target.value) }} onBlur={() => setTyped(null)} invalid={invalid} />
}

/** The read-only view of a row the builder cannot express: one line per stored set, its rest (`children`), and the way out. */
function StoredPrescription({ draft, onChange, children }: { draft: RowDraft; onChange: (d: RowDraft) => void; children: ReactNode }) {
  const { t } = useTranslation('workouts')
  const tt = (key: string, opts?: Record<string, unknown>) => String(t(key, opts as never))
  return (
    <div className="space-y-4 pt-2" data-testid={`prescription-${draft.key}`}>
      <p className="max-w-[560px] text-[0.9rem] text-muted">{t('rows.mixedNote')}</p>
      <ol className="space-y-1.5" data-testid={`stored-sets-${draft.key}`}>
        {(draft.raw?.sets ?? []).map((s, i) => {
          const load = fmtSetLoad(s, tt)
          return (
            <li key={i} className="flex flex-wrap items-baseline gap-x-3 font-mono text-[0.85rem] tracking-[0.02em] text-ink">
              <span className="w-[52px] text-[0.75rem] uppercase tracking-[0.12em] text-faint">{t('rows.setN', { n: i + 1 })}</span>
              <span>{load ? `${fmtTarget(s, tt)} @ ${load}` : fmtTarget(s, tt)}</span>
            </li>
          )
        })}
      </ol>
      {children}
      <Button type="button" variant="ghost" onClick={() => onChange(rewriteDraft(draft))}>{t('rows.mixedRewrite')}</Button>
    </div>
  )
}
