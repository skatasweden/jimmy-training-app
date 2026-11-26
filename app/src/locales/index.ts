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
import svAuth from './sv/auth.json'
import enAuth from './en/auth.json'
import svOrg from './sv/org.json'
import enOrg from './en/org.json'
import svAccount from './sv/account.json'
import enAccount from './en/account.json'
import svExercises from './sv/exercises.json'
import enExercises from './en/exercises.json'
import svWorkouts from './sv/workouts.json'
import enWorkouts from './en/workouts.json'
import svPrograms from './sv/programs.json'
import enPrograms from './en/programs.json'
import svAssignments from './sv/assignments.json'
import enAssignments from './en/assignments.json'
import svSessions from './sv/sessions.json'
import enSessions from './en/sessions.json'
import svFavorites from './sv/favorites.json'
import enFavorites from './en/favorites.json'
import svApi from './sv/api.json'
import enApi from './en/api.json'
import svExplore from './sv/explore.json'
import enExplore from './en/explore.json'
import svAbilities from './sv/abilities.json'
import enAbilities from './en/abilities.json'
import svSocial from './sv/social.json'
import enSocial from './en/social.json'

export const resources = {
  sv: { common: svCommon, auth: svAuth, org: svOrg, account: svAccount, exercises: svExercises, workouts: svWorkouts, programs: svPrograms, assignments: svAssignments, sessions: svSessions, favorites: svFavorites, api: svApi, explore: svExplore, abilities: svAbilities, social: svSocial },
  en: { common: enCommon, auth: enAuth, org: enOrg, account: enAccount, exercises: enExercises, workouts: enWorkouts, programs: enPrograms, assignments: enAssignments, sessions: enSessions, favorites: enFavorites, api: enApi, explore: enExplore, abilities: enAbilities, social: enSocial },
} as const

void i18next
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,
    fallbackLng: DEFAULT_LANGUAGE,
    supportedLngs: [...SUPPORTED_LANGUAGE_CODES],
    defaultNS: 'common',
    ns: ['common', 'auth', 'org', 'account', 'exercises', 'workouts', 'programs', 'assignments', 'sessions', 'favorites', 'api', 'explore', 'abilities', 'social'],
    interpolation: { escapeValue: false }, // React escapes
    detection: {
      order: ['localStorage', 'navigator'],
      lookupLocalStorage: 'lang',
      caches: ['localStorage'],
    },
    react: { useSuspense: false },
  })

export default i18next
