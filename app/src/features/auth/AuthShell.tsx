import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Card } from '@/components/ui/Card'
import { LanguagePicker } from '@/components/language/LanguagePicker'

/** Wordmark + one paper-2 panel on the paper ground. All four auth pages use it — start.css stays scoped to `/`. */
export function AuthShell({ title, eyebrow, children, footer }: { title: string; eyebrow?: string; children: ReactNode; footer?: ReactNode }) {
  const { t } = useTranslation('common')
  return (
    <main className="min-h-[100dvh] flex flex-col items-center justify-center px-5 py-12">
      <Link to="/" className="mb-8 font-display font-bold text-[1.45rem] tracking-[0.04em] text-ink">
        {t('app.name')}
      </Link>
      <Card className="w-full max-w-[440px] animate-fade-up">
        {eyebrow ? <p className="eyebrow mb-3">{eyebrow}</p> : null}
        <h1 className="text-[clamp(1.6rem,1.2rem+1.4vw,2.1rem)] mb-6">{title}</h1>
        {children}
      </Card>
      {footer ? <div className="mt-6 text-[0.9rem] text-muted">{footer}</div> : null}
      <div className="mt-8"><LanguagePicker /></div>
    </main>
  )
}
