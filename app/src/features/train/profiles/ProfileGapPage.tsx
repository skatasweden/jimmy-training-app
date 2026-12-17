import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import {
  useAbilityCatalog, useCopyProfile, useDeleteProfile, useProfileGap,
  type CatalogAbility, type GapItem, type ProfileLevel,
  profileKeys,
} from '@/hooks/useRequirementProfiles'
import { useAbilityCatalog as useTestCatalog, type CatalogEntry } from '@/hooks/useAbilityTests'
import { TestSheet } from '@/features/train/abilities/TestsSection'
import { MaxSheet } from '@/features/train/abilities/AbilitySheets'
import { barPlace } from './target-bar'
import { Segmented } from '@/components/ui/Segmented'
import { Pills } from '@/components/ui/Pills'
import { EmptyState } from '@/components/ui/EmptyState'
import { CARD, DANGER_SMALL, PRIMARY, QUIET, QUIET_SMALL, START_SMALL } from '@/components/soft/soft'
import { DraftTag } from './ProfilesPage'
import { levelName, profileDescription, profileName, useItemName, useLang, useValueText } from './profile-text'

/**
 * The filter over the tested items: all of them, the ones under the requirement, the ones that meet it
 * (Erik 2026-12-16) — and the three that give the most right now, which used to be a card of its own above
 * the list (Erik 2026-12-17: one section, not two; seeing your weaknesses and strengths is what people come for).
 */
const SHOW = ['all', 'weak', 'strong', 'focus'] as const
type Show = (typeof SHOW)[number]

/** Weaknesses: under the requirement, the biggest gap first. Strengths: met, the furthest over first. */
function filterItems(items: GapItem[], show: Exclude<Show, 'focus'>, catalog: CatalogAbility[] | undefined): GapItem[] {
  if (show === 'all') return items
  if (show === 'weak') return items.filter((i) => i.status_vs_target === 'gap').sort((a, b) => (b.shortfall ?? 0) - (a.shortfall ?? 0))
  const over = (i: GapItem) => {
    if (i.value === null || i.target_value === null) return 0
    const e = catalog?.find((c) => c.key === i.ability_key)
    return barPlace(i.value, i.target_value, i.better, e ? e.max - e.min : 1).off
  }
  return items.filter((i) => i.status_vs_target === 'met').sort((a, b) => over(b) - over(a))
}

const H2 = 'font-display text-[1.35rem] leading-[1.15] text-ink'
const META = 'text-[0.85rem] leading-[1.45] text-muted'

/** Which side gave the value of a sided ability (the one with the lower result counts). */
function countedSide(item: GapItem, catalog: CatalogAbility[] | undefined): 'left' | 'right' | null {
  if (!item.sided || item.value === null) return null
  const cur = catalog?.find((c) => c.key === item.ability_key)?.current
  if (!cur || cur.left === null || cur.right === null || cur.left === cur.right) return null
  return cur.left === item.value ? 'left' : cur.right === item.value ? 'right' : null
}

/**
 * `/o/:orgId/train/profiles/:profileId` — the gap to one profile at one level: every tested item with
 * your value, the target and how close you are, filtered to Alla · Svagheter · Styrkor · Ger mest nu, then
 * what you have not tested (never counted as zero). Each item is a bar with the requirement in
 * the middle — under to the left, over to the right (Erik 2026-12-16); a missing value is entered
 * right here, in the same sheets as the Förmåga page, or by your AI.
 * The gap is the server's (`GET /profiles/:id?level=`); nothing is worked out here.
 */
export function ProfileGapPage() {
  const { t } = useTranslation(['profiles', 'common'])
  const { profileId } = useParams<{ profileId: string }>()
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const navigate = useNavigate()
  const lang = useLang()
  const [level, setLevel] = useState<ProfileLevel | null>(null)
  const gap = useProfileGap(orgId, profileId, level)
  const catalog = useAbilityCatalog(orgId)
  const copy = useCopyProfile(orgId)
  const remove = useDeleteProfile(orgId)
  const [confirming, setConfirming] = useState(false)
  const [entering, setEntering] = useState<GapItem | null>(null)
  const [show, setShow] = useState<Show>('all')
  const [actionError, setActionError] = useState<string | null>(null)

  const data = gap.data
  const back = <p className="mt-4"><Link to={href('/train/profiles')} className="link-arrow inline-flex min-h-[44px] items-center">{t('profiles:gap.back')}</Link></p>
  if (!data) {
    return (
      <>
        {back}
        {gap.isLoading ? <p className="mt-6 text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
        {gap.isError ? <p className="mt-6 text-[0.9rem] text-danger">{apiErrorText(gap.error)}</p> : null}
      </>
    )
  }

  const p = data.profile
  const isApp = p.kind === 'system'
  const description = profileDescription(p, lang)
  const byId = new Map(data.items.map((i) => [i.id, i]))
  const focus = data.focus.map((id) => byId.get(id)).filter((i): i is GapItem => !!i)
  const tested = data.items.filter((i) => i.status_vs_target !== 'not_tested')
  const untested = data.items.filter((i) => i.status_vs_target === 'not_tested')
  const shown = show === 'focus' ? focus : filterItems(tested, show, catalog.data)

  async function onCopy() {
    setActionError(null)
    try {
      const made = await copy.mutateAsync(p.id)
      navigate(href(`/train/profiles/${made.id}`))
    } catch (err) { setActionError(apiErrorText(err)) }
  }
  async function onDelete() {
    setActionError(null)
    try {
      await remove.mutateAsync(p.id)
      navigate(href('/train/profiles'))
    } catch (err) { setActionError(apiErrorText(err)) }
  }

  return (
    <>
      {back}
      <h1 className="mb-3 mt-2 text-[clamp(2rem,1.5rem+2vw,2.6rem)]">{profileName(p, lang)}</h1>
      {isApp && p.status === 'draft' ? <div className="mb-3"><DraftTag /></div> : null}
      {description ? <p className="mb-4 text-[0.95rem] leading-[1.6] text-muted">{description}</p> : null}
      <p className="mb-6 border-l-2 border-accent pl-4 text-[0.92rem] leading-[1.5] text-ink" data-testid="profile-note">{t('profiles:gap.note')}</p>

      {p.levels.length > 1 ? (
        <div className="mb-6">
          <Segmented size="lg" tone="soft" label={t('profiles:gap.level')} options={p.levels} value={data.level} onChange={setLevel} render={(l) => levelName(p, l, t)} />
        </div>
      ) : (
        <p className={`mb-6 ${META}`}>{t('profiles:gap.level')}: {levelName(p, data.level, t)}</p>
      )}

      {data.items.length === 0 ? <EmptyState text={t('profiles:gap.empty')} /> : (
        <div className="space-y-10">
          <p className="text-[0.95rem] text-ink" data-testid="profile-summary">
            {t('profiles:gap.tested', { tested: data.tested, total: data.items.length })}
            {data.met_share !== null ? <span className="text-muted"> · {t('profiles:gap.metShare', { percent: Math.round(data.met_share * 100) })}</span> : null}
          </p>

          {tested.length > 0 ? (
            <section aria-labelledby="profile-all" className={`${CARD} p-5`}>
              <h2 id="profile-all" className={`mb-4 ${H2}`}>{t(`profiles:gap.headings.${show}`)}</h2>
              <div className="mb-5">
                <Pills label={t('profiles:gap.show')} options={SHOW} value={show} onChange={setShow} render={(o) => t(`profiles:gap.shows.${o}`)} />
              </div>
              {shown.length === 0 ? <p className={META} data-testid="profile-items-empty">{t(`profiles:gap.showsEmpty.${show}`)}</p> : show === 'focus' ? (
                <ol className="m-0 list-none space-y-4 p-0" data-testid="profile-items">
                  {shown.map((i, n) => <FocusRow key={i.id} item={i} n={n + 1} catalog={catalog.data} />)}
                </ol>
              ) : (
                <ul className="m-0 list-none p-0" data-testid="profile-items">
                  {shown.map((i) => <ItemRow key={i.id} item={i} catalog={catalog.data}/>)}
                </ul>
              )}
            </section>
          ) : null}

          {untested.length > 0 && show === 'all' ? (
            <section aria-labelledby="profile-untested" className={`${CARD} p-5`} data-testid="profile-untested">
              <h2 id="profile-untested" className={`mb-1 ${H2}`}>{t('profiles:gap.notTested')}</h2>
              <p className={`mb-4 ${META}`}>{t('profiles:gap.notTestedLead')}</p>
              <ul className="m-0 list-none p-0">
                {untested.map((i) => <UntestedRow key={i.id} item={i} catalog={catalog.data} onEnter={setEntering} />)}
              </ul>
            </section>
          ) : null}
        </div>
      )}

      <div className="mt-12 space-y-3">
        {isApp ? (
          <button type="button" className={PRIMARY} disabled={copy.isPending} onClick={() => void onCopy()}>{t('profiles:gap.copy')}</button>
        ) : p.own ? (
          <>
            <Link to={href(`/train/profiles/${p.id}/edit`)} className={`${QUIET} w-full`}>{t('profiles:gap.edit')}</Link>
            {confirming ? (
              <div className="rounded border border-line p-4" role="group" aria-label={t('profiles:gap.delete')}>
                <p className="mb-3 text-[0.95rem] text-ink">{t('profiles:gap.confirmDelete')}</p>
                <div className="flex flex-wrap gap-3">
                  <button type="button" className={DANGER_SMALL} disabled={remove.isPending} onClick={() => void onDelete()}>{t('profiles:gap.confirmYes')}</button>
                  <button type="button" className={QUIET_SMALL} onClick={() => setConfirming(false)}>{t('common:actions.cancel')}</button>
                </div>
              </div>
            ) : (
              <button type="button" className={`${QUIET} w-full`} onClick={() => setConfirming(true)}>{t('profiles:gap.delete')}</button>
            )}
          </>
        ) : null}
        {actionError ? <p role="alert" className="text-[0.85rem] text-danger">{actionError}</p> : null}
      </div>
      {entering && orgId ? <EnterSheet orgId={orgId} item={entering} onClose={() => setEntering(null)} /> : null}
    </>
  )
}

/** What the (i) under an item says: how the test is done, and which side counts for a sided one. */
function useItemInfo(catalog: CatalogAbility[] | undefined) {
  const { t } = useTranslation('profiles')
  const lang = useLang()
  return (item: GapItem): string[] => {
    const entry = item.exercise ? undefined : catalog?.find((c) => c.key === item.ability_key)
    const how = entry ? (entry.texts[lang] ?? entry.texts.en ?? entry.texts.sv)?.instructions : undefined
    const side = countedSide(item, catalog)
    return [how, side ? t(side === 'left' ? 'gap.sideLeft' : 'gap.sideRight') : null].filter((x): x is string => !!x)
  }
}

/**
 * One item's head: the name, your value on the right, and an (i) that opens the test's own words —
 * the explanation is there for whoever wants it, never in the way (Erik 2026-12-16).
 */
function ItemHead({ item, catalog }: { item: GapItem; catalog: CatalogAbility[] | undefined }) {
  const { t } = useTranslation('profiles')
  const name = useItemName(catalog)
  const text = useValueText()
  const info = useItemInfo(catalog)(item)
  const [open, setOpen] = useState(false)
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2">
        <p className="min-w-[7.5rem] flex-1 font-display text-[1.1rem] leading-[1.2] text-ink">{name(item)}</p>
        <span className="ml-auto flex shrink-0 items-center gap-2">
          {item.value !== null ? <span className="shrink-0 font-display text-[1.05rem] tabular-nums text-ink" data-testid="item-value">{text(item.value, item.unit)}</span> : null}
          {info.length > 0 ? (
            <button type="button" aria-expanded={open} aria-label={t('gap.info', { name: name(item) })} onClick={() => setOpen((o) => !o)}
              className={`-my-2 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${open ? 'text-ink' : 'text-faint'}`}>
              <span className={`flex h-5 w-5 items-center justify-center rounded-full border text-[0.72rem] font-semibold italic ${open ? 'border-ink bg-ink text-paper' : 'border-current'}`} aria-hidden="true">i</span>
            </button>
          ) : null}
        </span>
      </div>
      {open ? <div className="mt-2 space-y-1 text-[0.85rem] leading-[1.5] text-muted" data-testid="item-info">{info.map((x) => <p key={x}>{x}</p>)}</div> : null}
    </>
  )
}

/**
 * The requirement as the middle of a bar, its value under the line: your dot lands left of it when
 * you are under, right of it when you are over. The distance stands on the dot's side — calm ink under
 * ("−20 %"), green over ("+9 %") — never red, under is a direction, not a failure — so the bar explains itself without words (Erik 2026-12-16).
 * Without a value the bar is drawn empty, so the requirement still shows where it sits.
 */
function TargetBar({ item, catalog }: { item: GapItem; catalog: CatalogAbility[] | undefined }) {
  const { t } = useTranslation('profiles')
  const text = useValueText()
  if (item.target_value === null) return null
  const entry = catalog?.find((c) => c.key === item.ability_key)
  const range = entry ? entry.max - entry.min : 1
  const place = item.value === null ? null : barPlace(item.value, item.target_value, item.better, range)
  const met = item.status_vs_target === 'met'
  const percent = place ? Math.round(Math.abs(place.off) * 100) : 0
  const from = place ? Math.min(place.pos, 0.5) : 0.5
  const to = place ? Math.max(place.pos, 0.5) : 0.5
  const tone = met ? 'bg-accent' : 'bg-ink'
  return (
    <div className="mt-3" data-testid="target-bar" data-pos={place ? place.pos.toFixed(2) : undefined}>
      <div className="relative h-5" aria-hidden="true">
        <div className={`absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full ${place ? 'bg-paper-3' : 'border border-dashed border-line bg-transparent'}`} />
        {place ? <div className={`absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full ${tone}`} style={{ left: `${from * 100}%`, width: `${(to - from) * 100}%` }} /> : null}
        <div className="absolute left-1/2 top-0 h-5 w-[2px] -translate-x-1/2 rounded-full bg-ink" />
        {place ? <div className={`absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-paper ${tone}`} style={{ left: `${place.pos * 100}%` }} /> : null}
      </div>
      <div className="mt-1 grid grid-cols-[1fr_auto_1fr] items-baseline gap-2 text-[0.85rem] font-semibold leading-[1.3] tabular-nums">
        <span className="whitespace-nowrap text-ink" data-testid={place && !met ? 'target-word' : undefined}>{place && !met ? t('gap.minus', { percent: Math.max(1, percent) }) : ''}</span>
        <span className="text-center font-medium text-ink" aria-label={t('gap.requirement', { value: text(item.target_value, item.unit) })}>{text(item.target_value, item.unit)}</span>
        <span className="whitespace-nowrap text-right text-accent" data-testid={place && met ? 'target-word' : undefined}>{place && met ? (percent === 0 ? '✓' : t('gap.plus', { percent })) : ''}</span>
      </div>
    </div>
  )
}

function FocusRow({ item, n, catalog }: { item: GapItem; n: number; catalog: CatalogAbility[] | undefined }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-tint text-[0.9rem] font-semibold text-accent">{n}</span>
      <div className="min-w-0 flex-1">
        <ItemHead item={item} catalog={catalog} />
        <TargetBar item={item} catalog={catalog} />
      </div>
    </li>
  )
}

function ItemRow({ item, catalog }: { item: GapItem; catalog: CatalogAbility[] | undefined }) {
  return (
    <li className="border-b border-line py-4 first:pt-0 last:border-b-0 last:pb-0">
      <ItemHead item={item} catalog={catalog} />
      <TargetBar item={item} catalog={catalog} />
    </li>
  )
}

function UntestedRow({ item, catalog, onEnter }: { item: GapItem; catalog: CatalogAbility[] | undefined; onEnter: (item: GapItem) => void }) {
  const { t } = useTranslation('profiles')
  const href = useOrgHref()
  return (
    <li className="border-b border-line py-4 first:pt-0 last:border-b-0 last:pb-0" data-testid="untested-row">
      <ItemHead item={item} catalog={catalog} />
      <TargetBar item={item} catalog={catalog} />
      <div className="mt-3 flex flex-wrap gap-3">
        <button type="button" className={START_SMALL} onClick={() => onEnter(item)}>{t('gap.enter')}</button>
        <Link to={href('/train/connect')} className={QUIET_SMALL}>{t('gap.askAi')}</Link>
      </div>
    </li>
  )
}

/**
 * Entering a missing value from the gap page: a test in the test sheet, a max of an exercise in the
 * max sheet — the Förmåga page's own sheets, so there is one way to save. When it closes, the gap
 * is asked for again.
 */
function EnterSheet({ orgId, item, onClose }: { orgId: string; item: GapItem; onClose: () => void }) {
  const qc = useQueryClient()
  const tests = useTestCatalog(orgId)
  const close = () => { void qc.invalidateQueries({ queryKey: profileKeys.root(orgId) }); onClose() }
  if (item.exercise) {
    return createPortal(<MaxSheet orgId={orgId} start={{ exercise: { id: item.exercise.id, name: item.exercise.name }, entered: null }} listed={[]} onClose={close} />, document.body)
  }
  const entry: CatalogEntry | undefined = tests.data?.find((e) => e.key === item.ability_key)
  return entry ? createPortal(<TestSheet orgId={orgId} entry={entry} onClose={close} />, document.body) : null
}
