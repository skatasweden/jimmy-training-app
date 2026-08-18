import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/ui/EmptyState'

/** The athlete's home. Until slice 6/7 assigns programs it is one calm sentence. */
export function TrainHomePage() {
  const { t } = useTranslation('org')
  return (
    <>
      <h1 className="text-[clamp(2rem,1.5rem+2vw,2.6rem)] mt-4 mb-6">{t('train.title')}</h1>
      <EmptyState text={t('train.empty')} />
    </>
  )
}
