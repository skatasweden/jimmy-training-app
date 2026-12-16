import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import {
  useAbilityCatalog, useCopyProfile, useDeleteProfile, useProfileGap,
  type CatalogAbility, type GapItem, type ProfileLevel,
} from '@/hooks/useRequirementProfiles'
import { Segmented } from '@/components/ui/Segmented'
import { EmptyState } from '@/components/ui/EmptyState'
import { CARD, DANGER_SMALL, PRIMARY, QUIET, QUIET_SMALL, START_SMALL } from '@/components/soft/soft'
import { DraftTag } from './ProfilesPage'
import { profileDescription, profileName, useItemName, useLang, useValueText } from './profile-text'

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
 * `/o/:orgId/train/profiles/:profileId` — the gap to one profile at one level: the three items
 * that give the most right now, then every item with your value, the target and how close you are,
 * then what you have not tested (never counted as zero) with a way to the Förmåga page to test it.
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
      {isApp && p.status === 'draft' ? <p className={`mb-4 ${META}`}>{t('profiles:gap.draftNote')}</p> : null}
      <p className="mb-6 border-l-2 border-accent pl-4 text-[0.92rem] leading-[1.5] text-ink" data-testid="profile-note">{t('profiles:gap.note')}</p>

      {p.levels.length > 1 ? (
        <div className="mb-6">
          <Segmented size="lg" label={t('profiles:gap.level')} options={p.levels} value={data.level} onChange={setLevel} render={(l) => t(`profiles:levels.${l}`)} />
        </div>
      ) : (
        <p className={`mb-6 ${META}`}>{t('profiles:gap.level')}: {t(`profiles:levels.${data.level}`)}</p>
      )}

      {data.items.length === 0 ? <EmptyState text={t('profiles:gap.empty')} /> : (
        <div className="space-y-10">
          <p className="text-[0.95rem] text-ink" data-testid="profile-summary">
            {t('profiles:gap.tested', { tested: data.tested, total: data.items.length })}
            {data.met_share !== null ? <span className="text-muted"> · {t('profiles:gap.metShare', { percent: Math.round(data.met_share * 100) })}</span> : null}
          </p>

          {data.tested > 0 ? (
            <section aria-labelledby="profile-focus" className={`${CARD} p-5`} data-testid="profile-focus">
              <h2 id="profile-focus" className={`mb-3 ${H2}`}>{t('profiles:gap.focus')}</h2>
              {focus.length === 0 ? <p className={META}>{t('profiles:gap.focusEmpty')}</p> : (
                <ol className="m-0 list-none space-y-4 p-0">
                  {focus.map((i, n) => <FocusRow key={i.id} item={i} n={n + 1} catalog={catalog.data} />)}
                </ol>
              )}
            </section>
          ) : null}

          {tested.length > 0 ? (
            <section aria-labelledby="profile-all">
              <h2 id="profile-all" className={`mb-4 ${H2}`}>{t('profiles:gap.all')}</h2>
              <ul className="m-0 list-none border-t border-line p-0" data-testid="profile-items">
                {tested.map((i) => <ItemRow key={i.id} item={i} catalog={catalog.data} showSource={isApp} />)}
              </ul>
            </section>
          ) : null}

          {untested.length > 0 ? (
            <section aria-labelledby="profile-untested" data-testid="profile-untested">
              <h2 id="profile-untested" className={`mb-1 ${H2}`}>{t('profiles:gap.notTested')}</h2>
              <p className={`mb-4 ${META}`}>{t('profiles:gap.notTestedLead')}</p>
              <ul className="m-0 list-none border-t border-line p-0">
                {untested.map((i) => <UntestedRow key={i.id} item={i} catalog={catalog.data} />)}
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
    </>
  )
}

/** Your value and the target as one line: "Du 1,09 · Mål 1,25 × kroppsvikt". */
function useValueLine() {
  const { t } = useTranslation('profiles')
  const text = useValueText()
  return (item: GapItem) => {
    const target = item.target_value === null ? t('gap.noTarget') : `${t('gap.target')} ${text(item.target_value, item.unit)}`
    if (item.value === null) return target
    return `${t('gap.you')} ${text(item.value, item.unit)} · ${target}`
  }
}

function SideNote({ item, catalog }: { item: GapItem; catalog: CatalogAbility[] | undefined }) {
  const { t } = useTranslation('profiles')
  const side = countedSide(item, catalog)
  return side ? <p className="mt-0.5 text-[0.82rem] text-faint">{t(side === 'left' ? 'gap.sideLeft' : 'gap.sideRight')}</p> : null
}

/** How close: a thin bar (full = met) and a word — "Uppnått" or "12 % kvar". Never red. */
function Closeness({ item }: { item: GapItem }) {
  const { t } = useTranslation('profiles')
  if (item.status_vs_target === 'no_target' || item.shortfall === null) return null
  const met = item.status_vs_target === 'met'
  const share = met ? 1 : Math.max(0, Math.min(1, 1 - item.shortfall))
  return (
    <div className="mt-2 flex items-center gap-3">
      <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-paper-3" aria-hidden="true">
        <div className={`h-full rounded-full ${met ? 'bg-accent' : 'bg-muted'}`} style={{ width: `${Math.round(share * 100)}%` }} />
      </div>
      <span className={`shrink-0 whitespace-nowrap text-[0.85rem] font-medium tabular-nums ${met ? 'text-accent' : 'text-muted'}`}>
        {met ? `✓ ${t('gap.met')}` : t('gap.left', { percent: Math.max(1, Math.round(item.shortfall * 100)) })}
      </span>
    </div>
  )
}

function FocusRow({ item, n, catalog }: { item: GapItem; n: number; catalog: CatalogAbility[] | undefined }) {
  const name = useItemName(catalog)
  const line = useValueLine()
  return (
    <li className="flex gap-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-tint text-[0.9rem] font-semibold text-accent">{n}</span>
      <div className="min-w-0 flex-1">
        <p className="font-display text-[1.1rem] leading-[1.2] text-ink">{name(item)}</p>
        <p className="mt-0.5 text-[0.88rem] tabular-nums text-muted">{line(item)}</p>
        <SideNote item={item} catalog={catalog} />
        <Closeness item={item} />
      </div>
    </li>
  )
}

function ItemRow({ item, catalog, showSource }: { item: GapItem; catalog: CatalogAbility[] | undefined; showSource: boolean }) {
  const { t } = useTranslation('profiles')
  const name = useItemName(catalog)
  const line = useValueLine()
  return (
    <li className="border-b border-line py-4">
      <p className="font-display text-[1.1rem] leading-[1.2] text-ink">{name(item)}</p>
      <p className="mt-0.5 text-[0.88rem] tabular-nums text-muted">{line(item)}</p>
      <SideNote item={item} catalog={catalog} />
      <Closeness item={item} />
      {showSource ? <SourceLine item={item} /> : <p className="mt-1 text-[0.8rem] text-faint">{t('gap.weight', { weight: item.weight })}</p>}
    </li>
  )
}

/** Where an app profile's target comes from, plainly. */
function SourceLine({ item }: { item: GapItem }) {
  const { t } = useTranslation('profiles')
  const parts = [t('gap.source', { source: t(`sources.${item.source}`) }), item.source_note, t('gap.weight', { weight: item.weight })].filter(Boolean)
  return <p className="mt-1 text-[0.8rem] leading-[1.4] text-faint">{parts.join(' · ')}</p>
}

function UntestedRow({ item, catalog }: { item: GapItem; catalog: CatalogAbility[] | undefined }) {
  const { t } = useTranslation('profiles')
  const href = useOrgHref()
  const name = useItemName(catalog)
  const line = useValueLine()
  return (
    <li className="flex min-h-[64px] items-center gap-4 border-b border-line py-3">
      <div className="min-w-0 flex-1">
        <p className="font-display text-[1.05rem] leading-[1.2] text-ink">{name(item)}</p>
        <p className="mt-0.5 text-[0.88rem] tabular-nums text-muted">{line(item)}</p>
      </div>
      <Link to={href('/train/abilities')} className={START_SMALL}>{t('gap.test')}</Link>
    </li>
  )
}
