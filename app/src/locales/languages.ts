/** Supported UI languages. Swedish is the source language; English parity is enforced by tests. */
export const SUPPORTED_LANGUAGE_CODES = ['sv', 'en'] as const
export type LanguageCode = (typeof SUPPORTED_LANGUAGE_CODES)[number]
export const DEFAULT_LANGUAGE: LanguageCode = 'sv'
