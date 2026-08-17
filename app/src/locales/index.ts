// i18next initialization — module-scope side effect. `import './locales'` MUST be the first import
// in main.tsx so the language is resolved before React mounts (CLAUDE.md "Language Rules").
//
// Namespaces are bundled synchronously for now (tiny). When a namespace grows large, load it lazily
// with i18next-resources-to-backend behind its own <Suspense> — never let a lazy namespace suspend
// the whole app (keyholder's mail-thread regression).
import i18next from 'i18next'
import { initReactI18next } from 'react-i18next'
import LanguageDetector from 'i18next-browser-languagedetector'

import { DEFAULT_LANGUAGE, SUPPORTED_LANGUAGE_CODES } from './languages'
import svCommon from './sv/common.json'
import enCommon from './en/common.json'

export const resources = {
  sv: { common: svCommon },
  en: { common: enCommon },
} as const

void i18next
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,
    fallbackLng: DEFAULT_LANGUAGE,
    supportedLngs: [...SUPPORTED_LANGUAGE_CODES],
    defaultNS: 'common',
    ns: ['common'],
    interpolation: { escapeValue: false }, // React escapes
    detection: {
      order: ['localStorage', 'navigator'],
      lookupLocalStorage: 'lang',
      caches: ['localStorage'],
    },
    react: { useSuspense: false },
  })

export default i18next
