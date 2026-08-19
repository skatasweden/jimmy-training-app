import { NavLink, Outlet, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { AppHeader, Wrap } from '@/components/ui/AppHeader'

/**
 * Coach dashboard shell (DESIGN.md "The two surfaces"): the start page's header — wordmark, quiet
 * nav links with the growing underline, paper on a hairline — and content in the same `wrap`
 * column. No sidebar, no dark surface. Nav entries are added per slice — no grey placeholders.
 */
const navClass = () => 'nav-link whitespace-nowrap text-ink'

export function CoachLayout() {
  const { t } = useTranslation('common')
  const { org } = useActiveOrg()
  const href = useOrgHref()
  const { signOut } = useAuth()

  return (
    <div className="min-h-[100dvh]">
      <AppHeader
        nav={
          <>
            <NavLink to={href('/coach')} end className={navClass}>{t('nav.home')}</NavLink>
            <NavLink to={href('/coach/exercises')} className={navClass}>{t('nav.exercises')}</NavLink>
            <NavLink to={href('/coach/workouts')} className={navClass}>{t('nav.workouts')}</NavLink>
            <NavLink to={href('/coach/programs')} className={navClass}>{t('nav.programs')}</NavLink>
            <NavLink to={href('/coach/athletes')} className={navClass}>{t('nav.athletes')}</NavLink>
            <NavLink to={href('/coach/members')} className={navClass}>{t('nav.members')}</NavLink>
            <NavLink to={href('/coach/api')} className={navClass}>{t('nav.api')}</NavLink>
            <NavLink to={href('/coach/settings')} className={navClass}>{t('nav.settings')}</NavLink>
          </>
        }
        aside={
          <>
            <Link to={href('/train')} className="nav-link text-ink whitespace-nowrap">{t('nav.train')}</Link>
            <Link to="/konto" className="nav-link text-ink whitespace-nowrap">{t('nav.account')}</Link>
            <button type="button" onClick={() => void signOut()} className="nav-link text-ink whitespace-nowrap cursor-pointer">{t('actions.logout')}</button>
          </>
        }
      />
      <main className="py-10 md:py-14">
        <Wrap>
          <p className="eyebrow eyebrow--faint mb-6">{org.name}</p>
          <Outlet />
        </Wrap>
      </main>
    </div>
  )
}
