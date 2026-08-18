import { Link, NavLink, Outlet } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'

/** Athlete shell: mobile-first, max-w-[520px], bottom bar with one tab for now ("Idag"). Targets ≥44px, text ≥14px. */
export function TrainLayout() {
  const { t } = useTranslation('common')
  const { org } = useActiveOrg()
  const href = useOrgHref()
  return (
    <div className="min-h-[100dvh] bg-bg">
      <header className="mx-auto flex w-full max-w-[520px] items-center justify-between px-4 pt-5">
        <span className="text-[13px] font-medium text-text-muted">{org.name}</span>
        <Link to="/konto" className="min-h-[44px] inline-flex items-center text-sm font-medium text-text-body hover:text-brown">{t('nav.account')}</Link>
      </header>
      <main className="mx-auto w-full max-w-[520px] px-4 pb-24 pt-2">
        <Outlet />
      </main>
      <nav className="fixed inset-x-0 bottom-0 border-t-[1.5px] border-border bg-white">
        <div className="mx-auto flex w-full max-w-[520px]">
          <NavLink
            to={href('/train')}
            end
            className={({ isActive }) => `flex min-h-[56px] flex-1 items-center justify-center text-sm font-semibold [touch-action:manipulation] ${isActive ? 'text-brown' : 'text-text-muted'}`}
          >
            {t('nav.today')}
          </NavLink>
        </div>
      </nav>
    </div>
  )
}
