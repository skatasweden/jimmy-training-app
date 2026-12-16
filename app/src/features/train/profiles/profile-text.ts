import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { formatClock, formatNumber } from '@/lib/coach'
import { isClock } from '@/lib/test-time'
import { pickDescription, pickName } from '@/lib/content-name'
import { useExerciseName } from '@/hooks/useExerciseName'
import type { CatalogAbility, ProfileItem, ProfileLevel, ProfileSummary } from '@/hooks/useRequirementProfiles'

/**
 * Words for the requirement-profile pages: a profile's name in the reader's language (the
 * translation, else English, else the original), an ability's name from the catalog, an item's
 * name (the lift for a max, "× kroppsvikt" when per body weight) and a value with its unit.
 * Nothing is calculated here.
 */

const FALLBACK = 'en'

export function useLang(): string {
  const { i18n } = useTranslation()
  return i18n.resolvedLanguage ?? i18n.language
}

export function profileName(p: Pick<ProfileSummary, 'name' | 'translations'>, lang: string): string {
  return pickName(p.name, p.translations, undefined, lang)
}

/** A level's name in one profile: its own (a climbing grade band, "V0–V2") or the app's word. */
export function levelName(p: { level_names?: ProfileSummary['level_names'] } | null | undefined, level: ProfileLevel, t: (key: string) => string): string {
  return p?.level_names?.[level] ?? t(`profiles:levels.${level}`)
}

export function profileDescription(p: Pick<ProfileSummary, 'description' | 'translations'>, lang: string): string | null {
  return pickDescription(p.description, p.translations, lang)
}

export function abilityName(a: Pick<CatalogAbility, 'key' | 'texts'> | undefined, key: string, lang: string): string {
  if (!a) return key
  return a.texts[lang]?.name || a.texts[FALLBACK]?.name || a.texts.sv?.name || a.key
}

/** The catalog's units are written in Swedish; the few that are words get the reader's language. */
export function useUnit() {
  const { t } = useTranslation('profiles')
  return useCallback((unit: string): string => {
    switch (unit) {
      case '× BW': return t('perBw')
      case 'poäng': return t('units.points')
      case 'st': return t('units.reps')
      case 'slag/min': return t('units.bpm')
      default: return unit
    }
  }, [t])
}

/** A value with its unit: "1,09 × kroppsvikt", "45 cm", "4:30 /km" — kept on one line. */
export function useValueText() {
  const lang = useLang()
  const unitText = useUnit()
  // no-break spaces: "1,25 × kroppsvikt" never breaks inside itself
  return useCallback((value: number, unit: string): string => {
    const text = unit === 's/km' ? `${formatClock(value)} /km` : isClock(value, unit) ? formatClock(value) : `${formatNumber(value, lang)} ${unitText(unit)}`
    return text.replace(/ /g, '\u00a0')
  }, [lang, unitText])
}

/** An item's name: the ability, or the lift for a max ("Knäböj × kroppsvikt"). */
export function useItemName(catalog: CatalogAbility[] | undefined) {
  const lang = useLang()
  const exName = useExerciseName()
  const { t } = useTranslation('profiles')
  return useCallback((item: Pick<ProfileItem, 'ability_key' | 'exercise' | 'per_body_weight'>): string => {
    if (item.ability_key === 'one_rm_kg' && item.exercise) {
      const name = exName(item.exercise)
      return item.per_body_weight ? `${name} ${t('perBw')}` : name
    }
    return abilityName(catalog?.find((c) => c.key === item.ability_key), item.ability_key, lang)
  }, [catalog, exName, lang, t])
}
