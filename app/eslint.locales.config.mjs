// Locale-file lint — machine-canonical locale JSON (keyholder i18n T7). Sorted keys, no duplicate
// keys, 2-space indent, trailing newline: concurrent sessions adding keys produce deterministic
// layouts and silent duplicate keys (JSON.parse: last one wins) become visible violations.
// Run via `npm run lint:locales` (root). Wired into the `vitest (app)` CI job.
import jsonc from 'eslint-plugin-jsonc'
import * as jsoncParser from 'jsonc-eslint-parser'

export default [
  {
    files: ['app/src/locales/**/*.json'],
    plugins: { jsonc },
    languageOptions: { parser: jsoncParser },
    rules: {
      'jsonc/sort-keys': 'error',
      'jsonc/no-dupe-keys': 'error',
      'jsonc/indent': ['error', 2],
      'eol-last': ['error', 'always'],
    },
  },
]
