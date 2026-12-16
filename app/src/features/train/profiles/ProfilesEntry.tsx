import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useOrgHref } from '@/lib/org-href'

const Chevron = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-faint"><path d="m9 6 6 6-6 6" /></svg>

/** The way from Förmåga to "Kravprofiler": one 64px row at the bottom of the page. */
export function ProfilesEntry() {
  const { t } = useTranslation('profiles')
  const href = useOrgHref()
  return (
    <section aria-labelledby="profiles-entry" className="mt-12">
      <h2 id="profiles-entry" className="sr-only">{t('title')}</h2>
      <Link to={href('/train/profiles')} className="flex min-h-[64px] items-center gap-4 border-y border-line py-3 [touch-action:manipulation] active:bg-paper-2" data-testid="profiles-entry">
        <span className="min-w-0 flex-1">
          <span className="block font-display text-[1.15rem] leading-[1.2] text-ink">{t('title')}</span>
          <span className="mt-0.5 block text-[0.9rem] leading-[1.45] text-muted">{t('entry')}</span>
        </span>
        <Chevron />
      </Link>
    </section>
  )
}
