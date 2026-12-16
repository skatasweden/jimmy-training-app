import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { parseNum } from '@/lib/session'
import {
  OWN_TEST_CATEGORIES, PROFILE_LEVELS, PROFILE_SOURCES,
  useAbilityCatalog, useCreateOwnTest, useCreateProfile, useProfileItems, useSaveProfile,
  type CatalogAbility, type OwnTestCategory, type ProfileSummary, type ProfileItem, type ProfileItemInput, type ProfileLevel, type ProfileSource,
} from '@/hooks/useRequirementProfiles'
import { useExerciseName } from '@/hooks/useExerciseName'
import { Input } from '@/components/ui/Input'
import { NumberInput } from '@/components/ui/NumberInput'
import { Textarea } from '@/components/ui/Textarea'
import { Segmented } from '@/components/ui/Segmented'
import { Sheet } from '@/components/ui/Sheet'
import { PRIMARY, QUIET, QUIET_SMALL } from '@/components/soft/soft'
import { ExercisePicker } from '@/features/coach/workouts/ExercisePicker'
import { abilityName, levelName, profileName, useLang, useUnit } from './profile-text'

const LABEL = 'mb-2 block text-[0.95rem] font-medium text-ink'
const H2 = 'font-display text-[1.35rem] leading-[1.15] text-ink'
const PICK_ROW = 'flex w-full min-h-[56px] items-center gap-3 rounded border border-line px-4 py-2 text-left [touch-action:manipulation] active:bg-paper-2'
const Chevron = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-faint"><path d="m9 6 6 6-6 6" /></svg>
const WEIGHTS = ['1', '2', '3', '4', '5'] as const
const BASES = ['kg', 'bw'] as const
const STATUSES = ['draft', 'approved'] as const
const BETTER = ['higher', 'lower'] as const
const SIDES = ['one', 'both'] as const

/** One item while it is being edited. `keep` carries what the editor does not show (sex, age, status) so a save never drops it. */
export interface DraftItem {
  key: string
  ability_key: string | null
  exercise: { id: string; name: string } | null
  per_body_weight: boolean
  level: ProfileLevel
  target: string
  weight: number
  source: ProfileSource
  note: string
  keep?: Pick<ProfileItem, 'sex' | 'age_min' | 'age_max' | 'status'>
}

let seq = 0
const newKey = () => `d${++seq}`

function fromItem(i: ProfileItem, lang: string): DraftItem {
  return {
    key: i.id, ability_key: i.ability_key, exercise: i.exercise ? { id: i.exercise.id, name: i.exercise.name } : null,
    per_body_weight: i.per_body_weight, level: i.level,
    target: i.target_value === null ? '' : new Intl.NumberFormat(lang, { maximumFractionDigits: 3, useGrouping: false }).format(i.target_value),
    weight: i.weight, source: i.source, note: i.source_note ?? '',
    keep: { sex: i.sex, age_min: i.age_min, age_max: i.age_max, status: i.status },
  }
}

type ItemError = 'ability' | 'exercise' | 'target'

/** Pure: the PUT body's items, or the first error per draft. */
export function toItemInputs(drafts: DraftItem[]): { ok: true; items: ProfileItemInput[] } | { ok: false; errors: Record<string, ItemError> } {
  const errors: Record<string, ItemError> = {}
  const items: ProfileItemInput[] = []
  for (const d of drafts) {
    if (!d.ability_key) { errors[d.key] = 'ability'; continue }
    const lift = d.ability_key === 'one_rm_kg'
    if (lift && !d.exercise) { errors[d.key] = 'exercise'; continue }
    const target = d.target.trim() ? parseNum(d.target) : null
    if (d.target.trim() && target === null) { errors[d.key] = 'target'; continue }
    items.push({
      ability_key: d.ability_key,
      exercise_id: lift ? d.exercise!.id : null,
      per_body_weight: lift && d.per_body_weight,
      level: d.level,
      target_value: target,
      weight: d.weight,
      source: d.source,
      source_note: d.note.trim() || null,
      ...(d.keep ?? {}),
    })
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, items }
}

/**
 * `/o/:orgId/train/profiles/new` and `/:profileId/edit` — an own profile: name, description,
 * status, and the items per level (an ability from the catalog or a test of your own; a lift and
 * "per kroppsvikt" for a max; the target, how much it matters 1–5 and where it comes from). Spara
 * sends the whole item list (PUT) and then the name, description and status (PATCH) — or, for a new
 * profile, everything in one POST. The app's own profiles are never edited here: copy one first.
 */
export function ProfileEditorPage() {
  const { profileId } = useParams<{ profileId: string }>()
  const { t } = useTranslation(['profiles', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const lang = useLang()
  const existing = useProfileItems(orgId, profileId)
  const [start, setStart] = useState<{ name: string; description: string; status: 'draft' | 'approved'; items: DraftItem[]; level_names?: ProfileSummary['level_names'] } | null>(profileId ? null : { name: '', description: '', status: 'draft', items: [] })

  useEffect(() => {
    if (start || !existing.data) return
    const p = existing.data
    setStart({ name: p.name, description: p.description ?? '', status: p.status, items: p.items_list.map((i) => fromItem(i, lang)), level_names: p.level_names })
  }, [existing.data, start, lang])

  const back = profileId ? `/train/profiles/${profileId}` : '/train/profiles'
  const head = <p className="mt-4"><Link to={href(back)} className="link-arrow inline-flex min-h-[44px] items-center">{t('common:actions.back')}</Link></p>
  if (profileId && existing.data && !(existing.data.kind === 'user' && existing.data.own)) {
    return <>{head}<p className="mt-6 text-[0.95rem] text-muted">{t('profiles:editor.notOwn')}</p></>
  }
  if (!start) {
    return (
      <>
        {head}
        {existing.isLoading ? <p className="mt-6 text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
        {existing.isError ? <p className="mt-6 text-[0.9rem] text-danger">{apiErrorText(existing.error)}</p> : null}
      </>
    )
  }
  return (
    <>
      {head}
      <h1 className="mb-6 mt-2 text-[clamp(2rem,1.5rem+2vw,2.6rem)]">
        {profileId && existing.data ? profileName(existing.data, lang) : t('profiles:editor.titleNew')}
      </h1>
      <ProfileForm orgId={orgId} profileId={profileId ?? null} start={start} />
    </>
  )
}

export function ProfileForm({ orgId, profileId, start }: {
  orgId: string
  profileId: string | null
  start: { name: string; description: string; status: 'draft' | 'approved'; items: DraftItem[]; level_names?: ProfileSummary['level_names'] }
}) {
  const { t } = useTranslation(['profiles', 'common'])
  const href = useOrgHref()
  const navigate = useNavigate()
  const catalog = useAbilityCatalog(orgId)
  const create = useCreateProfile(orgId)
  const save = useSaveProfile(orgId)
  const [name, setName] = useState(start.name)
  const [description, setDescription] = useState(start.description)
  const [status, setStatus] = useState(start.status)
  const [items, setItems] = useState<DraftItem[]>(start.items)
  const [level, setLevel] = useState<ProfileLevel>(start.items[0]?.level ?? 'recreational')
  const [nameError, setNameError] = useState(false)
  const [itemErrors, setItemErrors] = useState<Record<string, ItemError>>({})
  const [saveError, setSaveError] = useState<string | null>(null)
  const [picking, setPicking] = useState<null | { key: string; what: 'ability' | 'exercise' }>(null)

  const update = (key: string, patch: Partial<DraftItem>) => {
    setItems((all) => all.map((d) => (d.key === key ? { ...d, ...patch } : d)))
    setItemErrors((e) => { const { [key]: _, ...rest } = e; return rest })
  }
  const add = () => {
    const d: DraftItem = { key: newKey(), ability_key: null, exercise: null, per_body_weight: false, level, target: '', weight: 3, source: 'coach', note: '' }
    setItems((all) => [...all, d])
    setPicking({ key: d.key, what: 'ability' })
  }
  const shown = items.filter((d) => d.level === level)
  const count = (l: ProfileLevel) => items.filter((d) => d.level === l).length

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setSaveError(null)
    const trimmed = name.trim()
    setNameError(!trimmed)
    const built = toItemInputs(items)
    if (!built.ok) {
      setItemErrors(built.errors)
      const first = items.find((d) => built.errors[d.key])
      if (first) setLevel(first.level)
    }
    if (!trimmed || !built.ok) return
    const meta = { name: trimmed, description: description.trim() || null, status }
    try {
      const out = profileId
        ? await save.mutateAsync({ id: profileId, meta, items: built.items })
        : await create.mutateAsync({ ...meta, items: built.items })
      navigate(href(`/train/profiles/${out.id}`))
    } catch (err) { setSaveError(apiErrorText(err)) }
  }

  const pickingItem = picking ? items.find((d) => d.key === picking.key) : undefined
  const pending = create.isPending || save.isPending
  return (
    <form onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-8">
      <div className="space-y-5">
        <div>
          <label htmlFor="profile-name" className={LABEL}>{t('profiles:editor.name')}</label>
          <Input id="profile-name" value={name} maxLength={120} invalid={nameError} onChange={(e) => { setName(e.target.value); setNameError(false) }} />
          {nameError ? <p role="alert" className="mt-2 text-[0.85rem] text-danger">{t('profiles:editor.errors.name')}</p> : null}
        </div>
        <div>
          <label htmlFor="profile-description" className={LABEL}>{t('profiles:editor.description')}</label>
          <Textarea id="profile-description" rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div>
          <p className={LABEL} id="profile-status">{t('profiles:editor.status')}</p>
          <Segmented size="lg" label={t('profiles:editor.status')} options={STATUSES} value={status} onChange={setStatus} render={(s) => t(`profiles:editor.statuses.${s}`)} />
        </div>
      </div>

      <section aria-labelledby="profile-items-head" className="space-y-4">
        <h2 id="profile-items-head" className={H2}>{t('profiles:editor.items')}</h2>
        <Pills label={t('profiles:gap.level')} options={PROFILE_LEVELS} value={level} onChange={setLevel}
          render={(l) => (count(l) ? `${levelName(start, l, t)} (${count(l)})` : levelName(start, l, t))} />
        {shown.length === 0 ? <p className="text-[0.9rem] text-muted">{t('profiles:editor.levelEmpty')}</p> : (
          <ol className="m-0 list-none space-y-4 p-0" data-testid="profile-editor-items">
            {shown.map((d, n) => (
              <ItemEditor key={d.key} n={n + 1} draft={d} catalog={catalog.data} error={itemErrors[d.key] ?? null}
                onChange={(patch) => update(d.key, patch)}
                onPick={(what) => setPicking({ key: d.key, what })}
                onRemove={() => setItems((all) => all.filter((x) => x.key !== d.key))} />
            ))}
          </ol>
        )}
        <button type="button" className={`${QUIET} w-full`} onClick={add}>{t('profiles:editor.addItem')}</button>
      </section>

      <div className="space-y-3">
        <button type="submit" className={PRIMARY} disabled={pending}>{pending ? t('common:actions.saving') : t('common:actions.save')}</button>
        {saveError ? <p role="alert" className="text-[0.85rem] text-danger">{saveError}</p> : null}
      </div>

      {picking?.what === 'ability' && pickingItem ? (
        <AbilitySheet orgId={orgId} catalog={catalog.data} current={pickingItem.ability_key}
          onPick={(key) => { update(pickingItem.key, { ability_key: key, ...(key === 'one_rm_kg' ? {} : { exercise: null, per_body_weight: false }) }); setPicking(key === 'one_rm_kg' && !pickingItem.exercise ? { key: pickingItem.key, what: 'exercise' } : null) }}
          onClose={() => setPicking(null)} />
      ) : null}
      {picking?.what === 'exercise' && pickingItem ? (
        <Sheet label={t('profiles:editor.pickExercise')} closeLabel={t('common:actions.close')} onClose={() => setPicking(null)}>
          <div className="pt-4">
            <ExercisePicker orgId={orgId} autoFocus={false} onClose={() => setPicking(null)}
              onPick={(ex) => { update(pickingItem.key, { exercise: { id: ex.id, name: ex.name } }); setPicking(null) }} />
          </div>
        </Sheet>
      ) : null}
    </form>
  )
}

/**
 * A single choice as 44px pills that wrap (the Program filter's pills, DESIGN_SYSTEM "Program top"):
 * for choices whose words are too long for three equal segments at 320 px ("Forskning", "Valmentaja").
 */
function Pills<T extends string>({ label, options, value, onChange, render }: { label: string; options: readonly T[]; value: T | null; onChange: (v: T) => void; render: (v: T) => string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button key={o} type="button" aria-pressed={value === o} onClick={() => onChange(o)}
          className={`min-h-[44px] rounded-full px-4 text-[0.95rem] font-medium [touch-action:manipulation] active:scale-[0.97] ${value === o ? 'bg-ink text-paper' : 'bg-paper-2 text-ink'}`}>
          {render(o)}
        </button>
      ))}
    </div>
  )
}

function PickButton({ label, value, placeholder, onClick, invalid }: { label: string; value: string | null; placeholder: string; onClick: () => void; invalid?: boolean }) {
  return (
    <button type="button" aria-haspopup="dialog" onClick={onClick} className={`${PICK_ROW} ${invalid ? '!border-danger' : ''}`}>
      <span className="min-w-0 flex-1">
        <span className="block text-[0.8rem] text-muted">{label}</span>
        <span className={`block font-display text-[1.05rem] leading-[1.25] ${value ? 'text-ink' : 'text-faint'}`}>{value ?? placeholder}</span>
      </span>
      <Chevron />
    </button>
  )
}

function ItemEditor({ n, draft, catalog, error, onChange, onPick, onRemove }: {
  n: number
  draft: DraftItem
  catalog: CatalogAbility[] | undefined
  error: ItemError | null
  onChange: (patch: Partial<DraftItem>) => void
  onPick: (what: 'ability' | 'exercise') => void
  onRemove: () => void
}) {
  const { t } = useTranslation(['profiles', 'common'])
  const lang = useLang()
  const unitText = useUnit()
  const exName = useExerciseName()
  const ability = draft.ability_key ? catalog?.find((c) => c.key === draft.ability_key) : undefined
  const lift = draft.ability_key === 'one_rm_kg'
  const unit = lift ? (draft.per_body_weight ? t('profiles:perBw') : 'kg') : ability ? unitText(ability.unit) : ''
  const id = `item-${draft.key}`
  return (
    <li className="space-y-4 rounded border border-line p-4" aria-label={t('profiles:editor.itemN', { n })}>
      <PickButton label={t('profiles:editor.ability')} value={draft.ability_key ? abilityName(ability, draft.ability_key, lang) : null}
        placeholder={t('profiles:editor.pickAbility')} onClick={() => onPick('ability')} invalid={error === 'ability'} />
      {lift ? (
        <>
          <PickButton label={t('profiles:editor.exercise')} value={draft.exercise ? exName(draft.exercise) : null}
            placeholder={t('profiles:editor.pickExercise')} onClick={() => onPick('exercise')} invalid={error === 'exercise'} />
          <Pills label={t('profiles:editor.base')} options={BASES} value={draft.per_body_weight ? 'bw' : 'kg'}
            onChange={(b) => onChange({ per_body_weight: b === 'bw' })} render={(b) => t(`profiles:editor.bases.${b}`)} />
        </>
      ) : null}
      <div>
        <label htmlFor={`${id}-target`} className={LABEL}>{unit ? t('profiles:editor.targetUnit', { unit }) : t('profiles:editor.target')}</label>
        <NumberInput id={`${id}-target`} mode="decimal" widthClass="w-[160px]" value={draft.target} invalid={error === 'target'} onChange={(e) => onChange({ target: e.target.value })} />
      </div>
      <div>
        <p className={LABEL}>{t('profiles:editor.weight')}</p>
        <Segmented size="lg" label={t('profiles:editor.weight')} options={WEIGHTS} value={String(draft.weight) as (typeof WEIGHTS)[number]}
          onChange={(w) => onChange({ weight: Number(w) })} render={(w) => w} />
      </div>
      <div>
        <p className={LABEL}>{t('profiles:editor.source')}</p>
        <Pills label={t('profiles:editor.source')} options={PROFILE_SOURCES} value={draft.source}
          onChange={(s) => onChange({ source: s })} render={(s) => t(`profiles:sources.${s}`)} />
      </div>
      <div>
        <label htmlFor={`${id}-note`} className={LABEL}>{t('profiles:editor.note')}</label>
        <Input id={`${id}-note`} maxLength={500} value={draft.note} onChange={(e) => onChange({ note: e.target.value })} />
      </div>
      {error ? <p role="alert" className="text-[0.85rem] text-danger">{t(`profiles:editor.errors.${error}`)}</p> : null}
      <button type="button" className={QUIET_SMALL} onClick={onRemove}>{t('profiles:editor.remove')}</button>
    </li>
  )
}

/** Pick an ability from the catalog — or make a test of your own ("Eget test…") and pick that. */
function AbilitySheet({ orgId, catalog, current, onPick, onClose }: {
  orgId: string
  catalog: CatalogAbility[] | undefined
  current: string | null
  onPick: (key: string) => void
  onClose: () => void
}) {
  const { t } = useTranslation(['profiles', 'common'])
  const lang = useLang()
  const unitText = useUnit()
  const [own, setOwn] = useState(false)
  const list = (catalog ?? []).filter((a) => a.key !== 'body_weight_kg')
  return (
    <Sheet label={own ? t('profiles:ownTest.title') : t('profiles:editor.pickAbility')} closeLabel={t('common:actions.close')} onClose={onClose}>
      {own ? <OwnTestForm orgId={orgId} onMade={onPick} onCancel={() => setOwn(false)} /> : (
        <div className="pt-2">
          {!catalog ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
          <ul className="m-0 list-none border-t border-line p-0">
            {list.map((a) => (
              <li key={a.key} className="border-b border-line">
                <button type="button" onClick={() => onPick(a.key)} aria-pressed={current === a.key}
                  className="flex w-full min-h-[56px] items-center gap-3 py-2 text-left [touch-action:manipulation] active:bg-paper-2">
                  <span className="min-w-0 flex-1 text-[0.98rem] text-ink">{abilityName(a, a.key, lang)}</span>
                  <span className="shrink-0 text-[0.85rem] text-faint">{a.key === 'one_rm_kg' ? 'kg' : unitText(a.unit)}</span>
                  {current === a.key ? <span className="shrink-0 text-accent" aria-hidden="true">✓</span> : null}
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className={`${QUIET} mt-4 w-full`} onClick={() => setOwn(true)}>{t('profiles:ownTest.open')}</button>
        </div>
      )}
    </Sheet>
  )
}

function Labeled({ htmlFor, label, children, hint }: { htmlFor: string; label: string; children: ReactNode; hint?: string }) {
  return (
    <div>
      <label htmlFor={htmlFor} className={LABEL}>{label}</label>
      {children}
      {hint ? <p className="mt-2 text-[0.85rem] text-muted">{hint}</p> : null}
    </div>
  )
}

/** A test of your own: name, kind, unit, which way is better, one value or left and right, and the range a result falls in. */
function OwnTestForm({ orgId, onMade, onCancel }: { orgId: string; onMade: (key: string) => void; onCancel: () => void }) {
  const { t } = useTranslation(['profiles', 'common'])
  const make = useCreateOwnTest(orgId)
  const [name, setName] = useState('')
  const [category, setCategory] = useState<OwnTestCategory | null>(null)
  const [unit, setUnit] = useState('')
  const [better, setBetter] = useState<(typeof BETTER)[number]>('higher')
  const [sides, setSides] = useState<(typeof SIDES)[number]>('one')
  const [min, setMin] = useState('0')
  const [max, setMax] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    setError(null)
    const lo = parseNum(min), hi = parseNum(max)
    if (!name.trim()) return setError(t('profiles:ownTest.errors.name'))
    if (!category) return setError(t('profiles:ownTest.errors.category'))
    if (!unit.trim()) return setError(t('profiles:ownTest.errors.unit'))
    if (lo === null || hi === null || lo >= hi) return setError(t('profiles:ownTest.errors.range'))
    try {
      const made = await make.mutateAsync({ name: name.trim(), category, unit: unit.trim(), better, sided: sides === 'both', min: lo, max: hi, decimals: 1 })
      onMade(made.key)
    } catch (err) { setError(apiErrorText(err)) }
  }

  return (
    <div className="space-y-5 pt-4">
      <Labeled htmlFor="own-test-name" label={t('profiles:ownTest.name')}>
        <Input id="own-test-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
      </Labeled>
      <div>
        <p className={LABEL}>{t('profiles:ownTest.category')}</p>
        <Pills label={t('profiles:ownTest.category')} options={OWN_TEST_CATEGORIES} value={category} onChange={setCategory} render={(c) => t(`profiles:categories.${c}`)} />
      </div>
      <Labeled htmlFor="own-test-unit" label={t('profiles:ownTest.unit')} hint={t('profiles:ownTest.unitHint')}>
        <Input id="own-test-unit" value={unit} maxLength={20} className="!w-[160px]" onChange={(e) => setUnit(e.target.value)} />
      </Labeled>
      <div>
        <p className={LABEL}>{t('profiles:ownTest.better')}</p>
        <Segmented size="lg" label={t('profiles:ownTest.better')} options={BETTER} value={better} onChange={setBetter} render={(b) => t(`profiles:ownTest.${b}`)} />
      </div>
      <div>
        <p className={LABEL}>{t('profiles:ownTest.sides')}</p>
        <Segmented size="lg" label={t('profiles:ownTest.sides')} options={SIDES} value={sides} onChange={setSides} render={(s) => t(`profiles:ownTest.side.${s}`)} />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <Labeled htmlFor="own-test-min" label={t('profiles:ownTest.min')}>
          <NumberInput id="own-test-min" mode="decimal" value={min} onChange={(e) => setMin(e.target.value)} />
        </Labeled>
        <Labeled htmlFor="own-test-max" label={t('profiles:ownTest.max')}>
          <NumberInput id="own-test-max" mode="decimal" value={max} onChange={(e) => setMax(e.target.value)} />
        </Labeled>
      </div>
      {error ? <p role="alert" className="text-[0.85rem] text-danger">{error}</p> : null}
      <button type="button" className={PRIMARY} disabled={make.isPending} onClick={() => void submit()}>{t('profiles:ownTest.save')}</button>
      <button type="button" className={`${QUIET} w-full`} onClick={onCancel}>{t('common:actions.back')}</button>
    </div>
  )
}
