import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { useProfiles, type ProfileSummary } from '@/hooks/useRequirementProfiles'
import { EmptyState } from '@/components/ui/EmptyState'
import { QUIET, QUIET_SMALL } from '@/components/soft/soft'
import { profileDescription, profileName, useLang } from './profile-text'

const H2 = 'font-display text-[1.35rem] leading-[1.15] text-ink'
const META = 'font-mono text-[0.8rem] tracking-[0.02em] text-faint'
const ROW = 'flex min-h-[64px] items-center gap-4 py-4 [touch-action:manipulation] active:bg-paper-2'
const Chevron = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-faint"><path d="m9 6 6 6-6 6" /></svg>

/** The small tag an app profile carries while its targets are not reviewed. Never on your own. */
export function DraftTag() {
  const { t } = useTranslation('profiles')
  return <span className="inline-flex items-center rounded-chip bg-rest px-2 py-1 text-[0.78rem] font-medium leading-none text-rest-ink">{t('draftTag')}</span>
}

/**
 * `/o/:orgId/train/profiles` — "Kravprofiler": the app's profiles, then your own, in two separate
 * sections. Your own never look like the app's (no tag); an app profile carries "Utkast – inte
 * granskat" while its targets are drafts. A row opens the gap to that profile.
 */
export function ProfilesPage() {
  const { t } = useTranslation(['profiles', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const list = useProfiles(orgId)
  const app = (list.data ?? []).filter((p) => p.kind === 'system')
  const mine = (list.data ?? []).filter((p) => p.kind === 'user' && p.own)
  const add = <Link to={href('/train/profiles/new')} className={QUIET_SMALL}>{t('profiles:list.new')}</Link>

  return (
    <>
      <p className="mt-4"><Link to={href('/train/abilities')} className="link-arrow inline-flex min-h-[44px] items-center">{t('profiles:backToAbilities')}</Link></p>
      <h1 className="mb-3 mt-2 text-[clamp(2rem,1.5rem+2vw,2.6rem)]">{t('profiles:title')}</h1>
      <p className="mb-8 text-[0.95rem] leading-[1.6] text-muted">{t('profiles:list.lead')}</p>
      {list.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {list.isError ? <p className="text-[0.9rem] text-danger">{apiErrorText(list.error)}</p> : null}
      {list.data ? (
        <div className="space-y-12">
          <section aria-labelledby="profiles-app" data-testid="profiles-app">
            <h2 id="profiles-app" className={`mb-4 ${H2}`}>{t('profiles:list.app')}</h2>
            {app.length === 0 ? <EmptyState text={t('profiles:list.appEmpty')} /> : <ProfileRows profiles={app} />}
          </section>
          <section aria-labelledby="profiles-mine" data-testid="profiles-mine">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 id="profiles-mine" className={H2}>{t('profiles:list.mine')}</h2>
              {mine.length > 0 ? add : null}
            </div>
            {mine.length === 0
              ? <EmptyState text={t('profiles:list.mineEmpty')} action={<Link to={href('/train/profiles/new')} className={QUIET}>{t('profiles:list.new')}</Link>} />
              : <ProfileRows profiles={mine} />}
          </section>
        </div>
      ) : null}
    </>
  )
}

function ProfileRows({ profiles }: { profiles: ProfileSummary[] }) {
  const { t } = useTranslation('profiles')
  const href = useOrgHref()
  const lang = useLang()
  return (
    <ul className="m-0 list-none border-t border-line p-0">
      {profiles.map((p) => {
        const description = profileDescription(p, lang)
        const meta = [p.levels.map((l) => t(`levels.${l}`)).join(' · '), t('list.items', { count: p.items })].filter(Boolean).join(' · ')
        return (
          <li key={p.id} className="border-b border-line">
            <Link to={href(`/train/profiles/${p.id}`)} className={ROW}>
              <div className="min-w-0 flex-1">
                <p className="font-display text-[1.15rem] leading-[1.2] text-ink">{profileName(p, lang)}</p>
                {description ? <p className="mt-1 line-clamp-2 text-[0.9rem] leading-[1.45] text-muted">{description}</p> : null}
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <span className={META}>{meta}</span>
                  {p.kind === 'system' && p.status === 'draft' ? <DraftTag /> : null}
                </div>
              </div>
              <Chevron />
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
