import { Link, NavLink, Outlet } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'

/** Athlete shell: mobile-first, max-w-[520px], paper bottom bar on a hairline with the tabs Idag · Program · Favoriter · Historik. Targets ≥44px, text ≥14px. */
export function TrainLayout() {
  const { t } = useTranslation('common')
  const { org } = useActiveOrg()
  const href = useOrgHref()
  return (
    <div className="min-h-[100dvh]">
      <header className="mx-auto flex w-full max-w-[520px] items-center justify-between px-5 pt-5">
        <span className="eyebrow eyebrow--faint">{org.name}</span>
        <Link to="/konto" className="min-h-[44px] inline-flex items-center text-[0.9rem] text-muted hover:text-ink transition-colors duration-200">{t('nav.account')}</Link>
      </header>
      <main className="mx-auto w-full max-w-[520px] px-5 pb-24 pt-2">
        <Outlet />
      </main>
      <nav className="fixed inset-x-0 bottom-0 border-t border-line bg-paper">
        <div className="mx-auto flex w-full max-w-[520px]">
          <NavLink
            to={href('/train')}
            end
            className={({ isActive }) => `flex min-h-[56px] flex-1 items-center justify-center text-[0.9rem] font-medium [touch-action:manipulation] transition-colors duration-200 ${isActive ? 'text-ink' : 'text-faint'}`}
          >
            {t('nav.today')}
          </NavLink>
          <NavLink
            to={href('/train/programs')}
            className={({ isActive }) => `flex min-h-[56px] flex-1 items-center justify-center text-[0.9rem] font-medium [touch-action:manipulation] transition-colors duration-200 ${isActive ? 'text-ink' : 'text-faint'}`}
          >
            {t('nav.programs')}
          </NavLink>
          <NavLink
            to={href('/train/favorites')}
            className={({ isActive }) => `flex min-h-[56px] flex-1 items-center justify-center text-[0.9rem] font-medium [touch-action:manipulation] transition-colors duration-200 ${isActive ? 'text-ink' : 'text-faint'}`}
          >
            {t('nav.favorites')}
          </NavLink>
          <NavLink
            to={href('/train/history')}
            className={({ isActive }) => `flex min-h-[56px] flex-1 items-center justify-center text-[0.9rem] font-medium [touch-action:manipulation] transition-colors duration-200 ${isActive ? 'text-ink' : 'text-faint'}`}
          >
            {t('nav.history')}
          </NavLink>
        </div>
      </nav>
    </div>
  )
}
