import { NavLink, Outlet, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'

/**
 * Coach dashboard shell (DESIGN.md "The two surfaces"): dark-ink sidebar (a component, not a
 * theme), content on the beige desk. Nav entries are added per slice — no grey placeholders.
 */
const navClass = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-[10px] rounded-[10px] px-[10px] py-2 text-sm font-medium transition-colors duration-150 ${
    isActive ? 'bg-bg/10 text-bg' : 'text-bg/70 hover:text-bg'
  }`

export function CoachLayout() {
  const { t } = useTranslation('common')
  const { org } = useActiveOrg()
  const href = useOrgHref()
  const { signOut } = useAuth()

  return (
    <div className="min-h-[100dvh] bg-bg md:flex">
      <aside className="bg-brown text-bg px-4 py-[22px] md:w-[240px] md:shrink-0 md:min-h-[100dvh] md:sticky md:top-0 md:h-[100dvh] flex flex-col">
        <div className="mx-2 mb-[22px] font-display font-black text-[19px] tracking-[-0.03em]">{t('app.name')}</div>
        <nav className="flex md:flex-col gap-1 overflow-x-auto">
          <NavLink to={href('/coach')} end className={navClass}>{t('nav.home')}</NavLink>
          <NavLink to={href('/coach/members')} className={navClass}>{t('nav.members')}</NavLink>
          <NavLink to={href('/coach/settings')} className={navClass}>{t('nav.settings')}</NavLink>
        </nav>
        <nav className="mt-4 md:mt-auto flex md:flex-col gap-1 border-t border-bg/10 pt-4">
          <Link to="/konto" className="flex items-center rounded-[10px] px-[10px] py-2 text-sm font-medium text-bg/70 hover:text-bg transition-colors duration-150">{t('nav.account')}</Link>
          <Link to={href('/train')} className="flex items-center rounded-[10px] px-[10px] py-2 text-sm font-medium text-bg/70 hover:text-bg transition-colors duration-150">{t('nav.train')}</Link>
          <button type="button" onClick={() => void signOut()} className="flex items-center rounded-[10px] px-[10px] py-2 text-left text-sm font-medium text-bg/70 hover:text-bg transition-colors duration-150 cursor-pointer">{t('actions.logout')}</button>
        </nav>
        <div className="mt-4 border-t border-bg/10 px-[10px] pt-[10px] text-[12px] text-bg/50">{org.name}</div>
      </aside>
      <main className="flex-1 px-5 py-8 md:px-10 md:py-10">
        <div className="mx-auto w-full max-w-[1100px]">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
