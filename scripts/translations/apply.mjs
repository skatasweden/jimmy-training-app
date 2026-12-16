#!/usr/bin/env node
/**
 * Fill in missing translations through the open API (/api/v1) — the same engines the app uses.
 * Never overwrites: a language that already has a name is left as it is.
 *
 *   TRANSLATE_KEY=fs_live_… node scripts/translations/apply.mjs http://127.0.0.1:5195
 *
 * exercises.json: the shared exercise list, keyed by the Swedish name → { "<code>": "<name>" }.
 *   A trailing test stamp (" 4b08ed") is ignored when matching.
 * content.json: the key owner's own workouts and programs, keyed by the Swedish name →
 *   { "<code>": { name, description? } }.
 */
import { readFileSync } from 'node:fs'

const base = (process.argv[2] ?? 'http://127.0.0.1:5190').replace(/\/$/, '')
const key = process.env.TRANSLATE_KEY
if (!key) { console.error('Set TRANSLATE_KEY to an API key with write access.'); process.exit(1) }
const dir = new URL('.', import.meta.url)
const exercises = JSON.parse(readFileSync(new URL('exercises.json', dir), 'utf8'))
const content = JSON.parse(readFileSync(new URL('content.json', dir), 'utf8'))

async function call(method, path, body) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'user-agent': 'finsksisu-translations' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`)
  return json
}
const strip = (name) => name.replace(/ [0-9a-f]{6}$/, '')
let written = 0
const unmatched = []

const names = (await call('GET', '/exercises/names')).data
for (const [id, langs] of Object.entries(names)) {
  const wanted = exercises[strip(langs.sv)]
  if (!wanted) { if (!/ [0-9a-f]{6}$/.test(langs.sv)) unmatched.push(langs.sv); continue }
  for (const [lang, name] of Object.entries(wanted)) {
    if (langs[lang]) continue
    await call('PUT', `/exercises/${id}/translations/${lang}`, { name })
    written++
  }
}

async function fill(kind) {
  const list = (await call('GET', `/${kind}`, undefined)).data
  for (const row of list) {
    const wanted = content[kind][row.name]
    if (!wanted) continue
    const have = row.translations ?? {}
    const missing = Object.keys(wanted).filter((l) => !have[l])
    if (missing.length === 0) continue
    await call('PATCH', `/${kind}/${row.id}`, { translations: { ...wanted, ...have } })
    written += missing.length
  }
}
await fill('workouts')
await fill('programs')

console.log(`${written} translations written.`)
if (unmatched.length) console.log(`Exercises without an entry in exercises.json (${unmatched.length}):\n  ${unmatched.join('\n  ')}`)
