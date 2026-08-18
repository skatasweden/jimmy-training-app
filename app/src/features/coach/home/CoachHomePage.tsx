import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useProfile } from '@/hooks/useProfile'
import { Card } from '@/components/ui/Card'
import { PageHeader } from '@/components/ui/PageHeader'

/** Empty coach shell — greeting + what arrives next. Slices 3–6 replace the card with the overview. */
export function CoachHomePage() {
  const { t } = useTranslation('org')
  const { org } = useActiveOrg()
  const profile = useProfile()
  const title = profile.data ? t('coachHome.greeting', { name: profile.data.display_name }) : org.name
  return (
    <>
      <PageHeader title={title} />
      <Card className="max-w-[560px] animate-fade-up-100">
        <p className="text-[0.95rem] text-muted leading-[1.65]">{t('coachHome.comingNext')}</p>
      </Card>
    </>
  )
}
