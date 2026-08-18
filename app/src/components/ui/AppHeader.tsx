import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

/**
 * The start page's `.site-header` in its scrolled state, for every signed-in surface: wordmark left,
 * quiet nav links right, paper ground on a soft hairline. Sticky. `nav` = section links (coach
 * pages), `aside` = user links (account, train, logout).
 */
export function AppHeader({ nav, aside }: { nav?: ReactNode; aside?: ReactNode }) {
  const { t } = useTranslation('common')
  return (
    <header className="sticky top-0 z-40 border-b border-line-soft bg-paper/90 backdrop-blur-[10px]">
      <div className="mx-auto flex w-full max-w-[1180px] flex-wrap items-center gap-x-8 gap-y-2 px-[clamp(1.25rem,5vw,3.5rem)] py-3 min-h-[68px]">
        <Link to="/" className="font-display font-bold text-[1.45rem] tracking-[0.04em] text-ink mr-auto">
          {t('app.name')}
        </Link>
        {nav ? <nav className="order-3 flex w-full gap-x-6 gap-y-1 overflow-x-auto md:order-none md:w-auto md:gap-x-8">{nav}</nav> : null}
        {aside ? <nav className="flex items-center gap-x-6">{aside}</nav> : null}
      </div>
    </header>
  )
}

/** Page column under the header — the start page's `.wrap`. */
export function Wrap({ className = '', children }: { className?: string; children: ReactNode }) {
  return <div className={`mx-auto w-full max-w-[1180px] px-[clamp(1.25rem,5vw,3.5rem)] ${className}`}>{children}</div>
}
