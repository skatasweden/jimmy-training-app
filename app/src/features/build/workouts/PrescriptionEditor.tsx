import { useTranslation } from 'react-i18next'
import { LOAD_KINDS, WORKOUT_LIMITS, ZONE_LEVELS, levelOfZone, type LoadKind, type ZoneLevel } from '@/hooks/useWorkouts'
import { TARGET_KINDS, VALUE_LOAD_KINDS, emptySet, fmtLoad, fmtTarget, rewriteDraft, zoneOfDraft, type RowDraft, type SetDraft, type TargetKind } from '@/lib/prescription'
import { Button } from '@/components/ui/Button'
import { Pills } from '@/components/ui/Pills'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { NumberInput } from '@/components/ui/NumberInput'
import { Segmented } from '@/components/ui/Segmented'
import { Textarea } from '@/components/ui/Textarea'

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
 */
export function PrescriptionEditor({ draft, onChange, error }: { draft: RowDraft; onChange: (d: RowDraft) => void; error?: string | null }) {
  const { t } = useTranslation('workouts')
  if (draft.raw) return <StoredPrescription draft={draft} onChange={onChange} />
  const id = (suffix: string) => `row-${draft.key}-${suffix}`
  const set = <K extends keyof RowDraft>(k: K, v: RowDraft[K]) => onChange({ ...draft, [k]: v })
  const hasLoadValue = VALUE_LOAD_KINDS.includes(draft.load_kind)
  // A zone already says how hard, so its lines stay short: RPE and RIR are shown for a zone row only when it carries one (written through the API) — never hidden while they hold a value.
  const zone = draft.load_kind === 'zone'
  const showRpe = draft.load_kind !== 'rpe' && (!zone || draft.sets.some((s) => s.rpe.trim() !== ''))
  const showRir = draft.load_kind !== 'rir' && (!zone || draft.sets.some((s) => s.rir.trim() !== ''))
  // Rest after a set (spec 2026-12-18 §9): on every line when the sets vary; on the one template line only when it holds a value (written through the API) — never hidden, never clutter.
  const showSetRest = !draft.uniform || (draft.sets[0]?.rest.trim() ?? '') !== ''

  function setCount(raw: string) {
    const n = Math.max(0, Math.min(WORKOUT_LIMITS.setsMax, Math.round(Number(raw) || 0)))
    const sets = [...draft.sets]
    while (sets.length < n) sets.push({ ...(sets[sets.length - 1] ?? emptySet()) })
    onChange({ ...draft, set_count: n, sets: sets.slice(0, Math.max(n, 1)) })
  }
  function patchSet(i: number, patch: Partial<SetDraft>) {
    const sets = draft.sets.map((s, idx) => (idx === i ? { ...s, ...patch } : s))
    onChange({ ...draft, sets })
  }

  const targetLabel = t(`target.${draft.target_kind}`)

  return (
    <div className="space-y-5 pt-2" data-testid={`prescription-${draft.key}`}>
      <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
        <Field label={t('rows.setCount')} htmlFor={id('sets')}>
          <NumberInput id={id('sets')} mode="numeric" widthClass="w-[88px]" maxLength={2} value={draft.set_count ? String(draft.set_count) : ''} onChange={(e) => setCount(e.target.value)} />
        </Field>
        <div className="space-y-2">
          <p className="text-[0.95rem] font-medium text-ink">{t('rows.target')}</p>
          <Pills<TargetKind> options={TARGET_KINDS} value={draft.target_kind} onChange={(k) => set('target_kind', k)} label={t('rows.target')} render={(k) => t(`target.${k}`)} />
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-[0.95rem] font-medium text-ink">{t('rows.load')}</p>
        <Pills<LoadKind> options={LOAD_KINDS} value={draft.load_kind} onChange={(k) => set('load_kind', k)} label={t('rows.load')} render={(k) => t(`load.${k}`)} />
        {draft.load_kind === 'percent_rm' ? (
          <div className="pt-2">
            <Field label={t('rows.rmReps')} htmlFor={id('rm')}>
              <NumberInput id={id('rm')} mode="numeric" widthClass="w-[88px]" maxLength={2} value={draft.rm_reps} onChange={(e) => set('rm_reps', e.target.value)} />
            </Field>
          </div>
        ) : null}
        {draft.load_kind === 'free' ? (
          <div className="pt-2 max-w-[360px]">
            <Field label={t('rows.loadText')} htmlFor={id('free')}>
              <Input id={id('free')} maxLength={80} value={draft.load_text} onChange={(e) => set('load_text', e.target.value)} />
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
                const tpl = draft.sets[0] ?? emptySet()
                onChange({ ...draft, uniform: false, sets: Array.from({ length: Math.max(draft.set_count, 1) }, (_, i) => ({ ...(draft.sets[i] ?? tpl) })) })
              } else onChange({ ...draft, uniform: true })
            }}
            label={t('rows.sets')}
            render={(m) => t(`rows.${m}`)}
          />
        </div>
        {(draft.uniform ? [0] : Array.from({ length: Math.max(draft.set_count, 1) }, (_, i) => i)).map((i) => {
          const s = draft.sets[i] ?? emptySet()
          return (
            <div key={i} className="flex flex-wrap items-end gap-3">
              {!draft.uniform ? <span className="font-mono text-[0.75rem] uppercase tracking-[0.12em] text-faint w-[52px] pb-3">{t('rows.setN', { n: i + 1 })}</span> : null}
              <Field label={draft.target_kind === 'reps_range' ? `${targetLabel} · ${t('target.min')}` : targetLabel} htmlFor={id(`v${i}`)}>
                <NumberInput id={id(`v${i}`)} mode="numeric" widthClass="w-[96px]" maxLength={7} value={s.value} onChange={(e) => patchSet(i, { value: e.target.value })} invalid={!!error && !s.value} />
              </Field>
              {draft.target_kind === 'reps_range' ? (
                <Field label={t('target.max')} htmlFor={id(`m${i}`)}>
                  <NumberInput id={id(`m${i}`)} mode="numeric" widthClass="w-[96px]" maxLength={3} value={s.max} onChange={(e) => patchSet(i, { max: e.target.value })} />
                </Field>
              ) : null}
              {hasLoadValue ? (
                <Field label={t(`load.${draft.load_kind}`)} htmlFor={id(`l${i}`)}>
                  <NumberInput id={id(`l${i}`)} mode="decimal" widthClass="w-[110px]" maxLength={7} value={s.load} onChange={(e) => patchSet(i, { load: e.target.value })} />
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
                  <NumberInput id={id(`rpe${i}`)} mode="decimal" widthClass="w-[80px]" maxLength={4} value={s.rpe} onChange={(e) => patchSet(i, { rpe: e.target.value })} />
                </Field>
              ) : null}
              {showRir ? (
                <Field label={t('rows.rir')} htmlFor={id(`rir${i}`)}>
                  <NumberInput id={id(`rir${i}`)} mode="numeric" widthClass="w-[80px]" maxLength={2} value={s.rir} onChange={(e) => patchSet(i, { rir: e.target.value })} />
                </Field>
              ) : null}
              {showSetRest ? (
                <Field label={t('rows.restAfter')} htmlFor={id(`rest${i}`)}>
                  <NumberInput id={id(`rest${i}`)} mode="numeric" widthClass="w-[80px]" maxLength={4} placeholder={draft.rest_s.trim() || '–'} title={t('rows.restAfterHint')} value={s.rest} onChange={(e) => patchSet(i, { rest: e.target.value })} />
                </Field>
              ) : null}
            </div>
          )
        })}
      </div>

      <div className="grid gap-5 md:grid-cols-[120px_160px_1fr]">
        <Field label={t('rows.rest')} htmlFor={id('rest')}>
          <NumberInput id={id('rest')} mode="numeric" maxLength={4} value={draft.rest_s} onChange={(e) => set('rest_s', e.target.value)} />
        </Field>
        <Field label={t('rows.tempo')} htmlFor={id('tempo')} hint={t('rows.tempoHint')}>
          <Input id={id('tempo')} maxLength={WORKOUT_LIMITS.tempoMax} value={draft.tempo} onChange={(e) => set('tempo', e.target.value)} className="font-mono" />
        </Field>
        <Field label={t('rows.notes')} htmlFor={id('notes')} hint={t('rows.notesHint')}>
          <Textarea id={id('notes')} rows={2} maxLength={WORKOUT_LIMITS.notesMax} value={draft.notes} onChange={(e) => set('notes', e.target.value)} />
        </Field>
      </div>
      {error ? <p role="alert" className="text-[0.85rem] text-danger">{error}</p> : null}
    </div>
  )
}

/** The read-only view of a row the builder cannot express: one line per stored set, and the way out. */
function StoredPrescription({ draft, onChange }: { draft: RowDraft; onChange: (d: RowDraft) => void }) {
  const { t } = useTranslation('workouts')
  const tt = (key: string, opts?: Record<string, unknown>) => String(t(key, opts as never))
  return (
    <div className="space-y-4 pt-2" data-testid={`prescription-${draft.key}`}>
      <p className="max-w-[560px] text-[0.9rem] text-muted">{t('rows.mixedNote')}</p>
      <ol className="space-y-1.5" data-testid={`stored-sets-${draft.key}`}>
        {(draft.raw?.sets ?? []).map((s, i) => {
          const load = fmtLoad(s.load, tt)
          return (
            <li key={i} className="flex flex-wrap items-baseline gap-x-3 font-mono text-[0.85rem] tracking-[0.02em] text-ink">
              <span className="w-[52px] text-[0.75rem] uppercase tracking-[0.12em] text-faint">{t('rows.setN', { n: i + 1 })}</span>
              <span>{load ? `${fmtTarget(s, tt)} @ ${load}` : fmtTarget(s, tt)}</span>
            </li>
          )
        })}
      </ol>
      <Button type="button" variant="ghost" onClick={() => onChange(rewriteDraft(draft))}>{t('rows.mixedRewrite')}</Button>
    </div>
  )
}
