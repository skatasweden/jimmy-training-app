// i18next initialization — module-scope side effect. `import './locales'` MUST be the first import
// in main.tsx so the language is resolved before React mounts (CLAUDE.md "Language Rules").
//
// Every language folder and every namespace file is discovered (see ./languages.ts): adding a
// language or a namespace never touches this file. Namespaces are bundled synchronously (small).
// When one grows large, load it lazily behind its own <Suspense> — never let a lazy namespace
// suspend the whole app (keyholder's mail-thread regression).
import i18next from 'i18next'
import { initReactI18next } from 'react-i18next'
import LanguageDetector from 'i18next-browser-languagedetector'

import { DEFAULT_LANGUAGE, FALLBACK_CHAIN, SUPPORTED_LANGUAGE_CODES, supportedLanguage } from './languages'

type Namespace = Record<string, unknown>

const files = import.meta.glob<Namespace>(['./*/*.json', '!./*/_language.json'], { eager: true, import: 'default' })

/** resources[language][namespace] — built from the files on disk. */
export const resources: Record<string, Record<string, Namespace>> = {}
for (const [path, content] of Object.entries(files)) {
  const [, lng, file] = path.split('/')
  const ns = file!.replace(/\.json$/, '')
  ;(resources[lng!] ??= {})[ns] = content
}

export const NAMESPACES: readonly string[] = Object.keys(resources[DEFAULT_LANGUAGE] ?? {}).sort()

void i18next
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,
    fallbackLng: { default: [...FALLBACK_CHAIN] },
    supportedLngs: [...SUPPORTED_LANGUAGE_CODES],
    defaultNS: 'common',
    ns: [...NAMESPACES],
    interpolation: { escapeValue: false }, // React escapes
    detection: {
      // The account's saved language wins once signed in (useLanguageSync); before that: what the
      // person picked on this device, then the phone's / browser's language.
      order: ['localStorage', 'navigator'],
      lookupLocalStorage: 'lang',
      caches: ['localStorage'],
      // 'fi-FI' → 'fi'. A language we do not have is skipped; if none matches, English (then Swedish).
      convertDetectedLanguage: (lng: string) => supportedLanguage(lng) ?? lng,
    },
    react: { useSuspense: false },
  })

// <html lang> follows the language (screen readers, hyphenation of long Finnish words).
const setHtmlLang = (lng: string) => { if (typeof document !== 'undefined') document.documentElement.lang = lng }
setHtmlLang(i18next.resolvedLanguage ?? DEFAULT_LANGUAGE)
i18next.on('languageChanged', (lng) => setHtmlLang(i18next.resolvedLanguage ?? lng))

export default i18next
