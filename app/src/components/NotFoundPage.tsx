import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Card } from './ui/Card'

/** ONE 404 page — unknown routes and orgs you are not a member of look identical (no existence oracle). */
export function NotFoundPage() {
  const { t } = useTranslation('common')
  return (
    <main className="min-h-[100dvh] bg-bg flex items-center justify-center px-4">
      <Card className="w-full max-w-[420px] text-center">
        <h1 className="font-display font-extrabold text-[18px] text-brown tracking-[-0.02em]">{t('notFound.title')}</h1>
        <p className="mt-2 text-sm font-medium text-text-body leading-[1.62]">{t('notFound.text')}</p>
        <Link to="/" className="mt-5 inline-block text-sm font-medium text-brown underline underline-offset-4">{t('notFound.back')}</Link>
      </Card>
    </main>
  )
}
