import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Card } from '@/components/ui/Card'

/** Centered card on the beige desk with the wordmark. All four auth pages use it — never start.css. */
export function AuthShell({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  const { t } = useTranslation('common')
  return (
    <main className="min-h-[100dvh] bg-bg flex flex-col items-center justify-center px-4 py-10">
      <Link to="/" className="mb-7 font-display font-black text-[26px] tracking-[-0.03em] text-brown">
        {t('app.name')}
      </Link>
      <Card className="w-full max-w-[420px] animate-fade-up">
        <h1 className="font-display font-extrabold text-[22px] text-brown tracking-[-0.02em] mb-5">{title}</h1>
        {children}
      </Card>
      {footer ? <div className="mt-5 text-[13px] font-medium text-text-muted">{footer}</div> : null}
    </main>
  )
}
