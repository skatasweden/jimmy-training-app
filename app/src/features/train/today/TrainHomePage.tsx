import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/ui/EmptyState'

/** The athlete's home. Until slice 6/7 assigns programs it is one calm sentence. */
export function TrainHomePage() {
  const { t } = useTranslation('org')
  return (
    <>
      <h1 className="font-display font-black text-[30px] tracking-[-0.04em] leading-[1.05] text-brown mt-3 mb-5">{t('train.title')}</h1>
      <EmptyState text={t('train.empty')} />
    </>
  )
}
