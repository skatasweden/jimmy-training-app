import { useTranslation } from 'react-i18next'
import { Segmented } from '@/components/ui/Segmented'
import { setVariant, useVariant, type Variant } from '@/lib/variant'

const OPTIONS: readonly Variant[] = ['men', 'women']

/**
 * "Herr / Dam" — which number of a pair ("60/42,5 kg") the person uses. Nothing is chosen until
 * they choose (the app never guesses); the choice holds for every pair and stays on the phone.
 */
export function VariantPicker({ className = '' }: { className?: string }) {
  const { t } = useTranslation('workouts')
  const variant = useVariant()
  return (
    <div className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-2 ${className}`} data-testid="variant-picker">
      <span className="text-[0.9rem] text-muted">{t('wod.variant.label')}</span>
      <Segmented<Variant | ''> tone="inset" size="lg" options={OPTIONS} value={variant ?? ''} onChange={(v) => { if (v) setVariant(v) }} label={t('wod.variant.label')} render={(v) => (v ? t(`wod.variant.${v}`) : '')} />
    </div>
  )
}
