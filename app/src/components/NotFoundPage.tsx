import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Card } from './ui/Card'

/** ONE 404 page — unknown routes and orgs you are not a member of look identical (no existence oracle). */
export function NotFoundPage() {
  const { t } = useTranslation('common')
  return (
    <main className="min-h-[100dvh] flex items-center justify-center px-5">
      <Card className="w-full max-w-[440px] text-center">
        <p className="eyebrow eyebrow--faint mb-3">404</p>
        <h1 className="text-[clamp(1.6rem,1.2rem+1.4vw,2.1rem)]">{t('notFound.title')}</h1>
        <p className="mt-3 text-[0.95rem] text-muted leading-[1.65]">{t('notFound.text')}</p>
        <Link to="/" className="link-arrow mt-6">{t('notFound.back')}</Link>
      </Card>
    </main>
  )
}
