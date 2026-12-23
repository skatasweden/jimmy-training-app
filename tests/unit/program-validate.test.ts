import { describe, it, expect } from 'vitest'
import {
  DAY_WRITABLE_FIELDS, DAYS_MAX, maxPlannedWeek, normalizeDays, normalizeProgramInput, normalizeProgramPatch, resolveLengthWeeks, WRITABLE_FIELDS,
} from '../../server/program/validate'
import { copyName } from '../../server/program/duplicate'
import { OBJECT_REGISTRY, pickAllowed } from '../../server/middleware/org-access'

const WO_A = '11111111-1111-4111-8111-111111111111'
const WO_B = '22222222-2222-4222-8222-222222222222'
const DAY_1 = '33333333-3333-4333-8333-333333333333'

/** server/program/validate.ts — meta + day normalisers (slice 5). */
describe('program validation', () => {
  it('G5 allow-lists exclude every server-owned column; registry has program', () => {
    expect(WRITABLE_FIELDS).toEqual(['name', 'description', 'category', 'schedule_mode', 'length_weeks', 'is_template', 'translations'])
    for (const owned of ['id', 'org_id', 'slug', 'cover', 'created_by', 'created_at', 'updated_at', 'deleted_at', 'days']) expect(WRITABLE_FIELDS as readonly string[]).not.toContain(owned)
    expect(DAY_WRITABLE_FIELDS).toEqual(['id', 'workout_id', 'week_number', 'weekday', 'label', 'notes', 'is_optional', 'translations'])
    for (const owned of ['program_id', 'sequence_index', 'slot', 'created_at', 'updated_at']) expect(DAY_WRITABLE_FIELDS as readonly string[]).not.toContain(owned)
    expect(OBJECT_REGISTRY.program).toEqual({ table: 'programs', orgColumn: 'org_id' })
    expect(pickAllowed({ name: 'x', org_id: 'y', slug: 'z', deleted_at: 'now', days: [] }, WRITABLE_FIELDS)).toEqual({ name: 'x' })
  })

  it('create: trims, defaults (sequence, no length, not template), weekly gets 4 weeks by default, sequence refuses a length', () => {
    expect(normalizeProgramInput({ name: '  Grund  ' })).toEqual({
      ok: true, value: { name: 'Grund', description: null, category: null, schedule_mode: 'sequence', length_weeks: null, is_template: false, translations: {} },
    })
    expect(normalizeProgramInput({ name: 'V', schedule_mode: 'weekly' })).toEqual({
      ok: true, value: { name: 'V', description: null, category: null, schedule_mode: 'weekly', length_weeks: 4, is_template: false, translations: {} },
    })
    expect(normalizeProgramInput({ name: 'V', schedule_mode: 'weekly', length_weeks: 12, is_template: true, translations: {} }).ok).toBe(true)
    expect(normalizeProgramInput({ name: 'V', schedule_mode: 'weekly', length_weeks: 12, is_template: true, translations: {} })).toMatchObject({ ok: true, value: { length_weeks: 12, is_template: true, translations: {} } })
    expect(normalizeProgramInput({ name: 'S', length_weeks: 4 })).toEqual({ ok: false, error: 'invalid_length_weeks' })
    expect(normalizeProgramInput({ name: 'V', schedule_mode: 'weekly', length_weeks: 0 })).toEqual({ ok: false, error: 'invalid_length_weeks' })
    expect(normalizeProgramInput({ name: 'V', schedule_mode: 'weekly', length_weeks: 53 })).toEqual({ ok: false, error: 'invalid_length_weeks' })
    expect(normalizeProgramInput({ name: 'V', schedule_mode: 'weekly', length_weeks: '4' })).toEqual({ ok: false, error: 'invalid_length_weeks' })
    expect(normalizeProgramInput({ name: 'V', schedule_mode: 'monthly' })).toEqual({ ok: false, error: 'invalid_schedule_mode' })
    expect(normalizeProgramInput({ name: 'V', is_template: 'yes' })).toEqual({ ok: false, error: 'invalid_is_template' })
    expect(normalizeProgramInput({ name: '' })).toEqual({ ok: false, error: 'invalid_name' })
    expect(normalizeProgramInput({ name: 'x'.repeat(121) })).toEqual({ ok: false, error: 'invalid_name' })
    expect(normalizeProgramInput({ name: 'A', description: 'x'.repeat(4001) })).toEqual({ ok: false, error: 'invalid_description' })
    expect(normalizeProgramInput({ name: 'A', category: '  Skidor  ' })).toMatchObject({ ok: true, value: { category: 'Skidor' } })
    expect(normalizeProgramInput({ name: 'A', category: 'x'.repeat(41) })).toEqual({ ok: false, error: 'invalid_category' })
    expect(normalizeProgramInput({ name: 'A', category: 7 })).toEqual({ ok: false, error: 'invalid_category' })
    expect(normalizeProgramInput(null)).toEqual({ ok: false, error: 'invalid_body' })
  })

  it('patch: only present keys; name cannot be cleared; nothing → no_valid_fields; resolveLengthWeeks by mode', () => {
    expect(normalizeProgramPatch({ description: '' })).toEqual({ ok: true, value: { description: null } })
    expect(normalizeProgramPatch({ category: '' })).toEqual({ ok: true, value: { category: null } })
    expect(normalizeProgramPatch({ category: ' Simning ' })).toEqual({ ok: true, value: { category: 'Simning' } })
    expect(normalizeProgramPatch({ category: 'x'.repeat(41) })).toEqual({ ok: false, error: 'invalid_category' })
    expect(normalizeProgramPatch({ name: '   ' })).toEqual({ ok: false, error: 'invalid_name' })
    expect(normalizeProgramPatch({ schedule_mode: 'weekly', length_weeks: 8 })).toEqual({ ok: true, value: { schedule_mode: 'weekly', length_weeks: 8 } })
    expect(normalizeProgramPatch({ is_template: 1 })).toEqual({ ok: false, error: 'invalid_is_template' })
    expect(normalizeProgramPatch({ slug: 'x', org_id: 'y' })).toEqual({ ok: false, error: 'no_valid_fields' })
    expect(resolveLengthWeeks('weekly', null)).toEqual({ ok: true, value: 4 })
    expect(resolveLengthWeeks('weekly', 6)).toEqual({ ok: true, value: 6 })
    expect(resolveLengthWeeks('sequence', null)).toEqual({ ok: true, value: null })
    expect(resolveLengthWeeks('sequence', 6)).toEqual({ ok: false, error: 'invalid_length_weeks' })
  })

  it('sequence days: index from array order, rest marker needs a label, week/weekday refused, caps, uuid shapes', () => {
    const r = normalizeDays('sequence', null, [
      { workout_id: WO_A, label: ' Dag 1 — ben ', notes: 'Lugnt.', is_optional: true },
      { label: 'Vila' },
      { id: DAY_1.toUpperCase(), workout_id: WO_B.toUpperCase() },
    ])
    expect(r).toEqual({ ok: true, value: [
      { workout_id: WO_A, sequence_index: 1, week_number: null, weekday: null, slot: 1, label: 'Dag 1 — ben', notes: 'Lugnt.', is_optional: true, translations: {} },
      { workout_id: null, sequence_index: 2, week_number: null, weekday: null, slot: 1, label: 'Vila', notes: null, is_optional: false, translations: {} },
      { id: DAY_1, workout_id: WO_B, sequence_index: 3, week_number: null, weekday: null, slot: 1, label: null, notes: null, is_optional: false, translations: {} },
    ] })
    expect(normalizeDays('sequence', null, [{}])).toEqual({ ok: false, error: 'invalid_day' })
    expect(normalizeDays('sequence', null, [{ workout_id: WO_A, week_number: 1 }])).toEqual({ ok: false, error: 'invalid_day_shape' })
    expect(normalizeDays('sequence', null, [{ workout_id: WO_A, weekday: 3 }])).toEqual({ ok: false, error: 'invalid_day_shape' })
    expect(normalizeDays('sequence', null, [{ workout_id: 'nope' }])).toEqual({ ok: false, error: 'invalid_workout' })
    expect(normalizeDays('sequence', null, [{ id: 'nope', workout_id: WO_A }])).toEqual({ ok: false, error: 'invalid_day_id' })
    expect(normalizeDays('sequence', null, [{ id: DAY_1, workout_id: WO_A }, { id: DAY_1, workout_id: WO_B }])).toEqual({ ok: false, error: 'invalid_day_id' })
    expect(normalizeDays('sequence', null, [{ workout_id: WO_A, label: 'x'.repeat(81) }])).toEqual({ ok: false, error: 'invalid_label' })
    expect(normalizeDays('sequence', null, [{ workout_id: WO_A, notes: 'x'.repeat(1001) }])).toEqual({ ok: false, error: 'invalid_notes' })
    expect(normalizeDays('sequence', null, [{ workout_id: WO_A, is_optional: 'ja' }])).toEqual({ ok: false, error: 'invalid_is_optional' })
    expect(normalizeDays('sequence', null, 'nope')).toEqual({ ok: false, error: 'invalid_days' })
    expect(normalizeDays('sequence', null, [null])).toEqual({ ok: false, error: 'invalid_days' })
    expect(normalizeDays('sequence', null, Array.from({ length: DAYS_MAX + 1 }, () => ({ workout_id: WO_A })))).toEqual({ ok: false, error: 'invalid_days' })
    expect(normalizeDays('sequence', null, [])).toEqual({ ok: true, value: [] })
  })

  it('a rest day sent as workout_id null without a label is called "Vila", in every language; a day that says nothing is still refused', () => {
    const REST = { en: { name: 'Rest' }, fi: { name: 'Lepo' } }
    const label = (days: unknown, m: 'sequence' | 'weekly' = 'sequence') => {
      const r = normalizeDays(m, null, days)
      return r.ok ? r.value.map((d) => [d.workout_id, d.label, d.translations]) : r.error
    }
    expect(label([{ workout_id: WO_A }, { workout_id: null }])).toEqual([[WO_A, null, {}], [null, 'Vila', REST]])
    expect(label([{ workout_id: null, week_number: 1, weekday: 2, label: '  ' }], 'weekly')).toEqual([[null, 'Vila', REST]])
    // what was sent is kept
    expect(label([{ workout_id: null, label: 'Rörlighet' }])).toEqual([[null, 'Rörlighet', {}]])
    expect(label([{ workout_id: null, translations: { en: { name: 'Day off' } } }])).toEqual([[null, 'Vila', { en: { name: 'Day off' } }]])
    expect(label([{}])).toBe('invalid_day')
    expect(label([{ notes: 'Promenad' }])).toBe('invalid_day')
  })

  it('weekly days: week ≤ length, weekday 1–7, slot = ordinal within the cell in array order', () => {
    const r = normalizeDays('weekly', 2, [
      { workout_id: WO_A, week_number: 1, weekday: 1 },
      { workout_id: WO_B, week_number: 1, weekday: 1 },
      { label: 'Vila', week_number: 1, weekday: 2 },
      { workout_id: WO_A, week_number: 2, weekday: 7 },
      { workout_id: WO_A, week_number: 1, weekday: 1 },
    ])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.map((d) => [d.week_number, d.weekday, d.slot, d.sequence_index])).toEqual([[1, 1, 1, null], [1, 1, 2, null], [1, 2, 1, null], [2, 7, 1, null], [1, 1, 3, null]])
    expect(normalizeDays('weekly', 2, [{ workout_id: WO_A, week_number: 3, weekday: 1 }])).toEqual({ ok: false, error: 'invalid_week' })
    expect(normalizeDays('weekly', 2, [{ workout_id: WO_A, week_number: 0, weekday: 1 }])).toEqual({ ok: false, error: 'invalid_week' })
    expect(normalizeDays('weekly', 2, [{ workout_id: WO_A, weekday: 1 }])).toEqual({ ok: false, error: 'invalid_week' })
    expect(normalizeDays('weekly', 2, [{ workout_id: WO_A, week_number: 1 }])).toEqual({ ok: false, error: 'invalid_weekday' })
    expect(normalizeDays('weekly', 2, [{ workout_id: WO_A, week_number: 1, weekday: 8 }])).toEqual({ ok: false, error: 'invalid_weekday' })
    expect(normalizeDays('weekly', 2, [{ workout_id: WO_A, week_number: 1.5, weekday: 1 }])).toEqual({ ok: false, error: 'invalid_week' })
    // length null → the default (4) applies
    expect(normalizeDays('weekly', null, [{ workout_id: WO_A, week_number: 4, weekday: 1 }]).ok).toBe(true)
    expect(normalizeDays('weekly', null, [{ workout_id: WO_A, week_number: 5, weekday: 1 }])).toEqual({ ok: false, error: 'invalid_week' })
    expect(maxPlannedWeek([{ week_number: 2 }, { week_number: null }, { week_number: 5 }])).toBe(5)
    expect(maxPlannedWeek([])).toBe(0)
  })

  it('copyName appends "(kopia)" and keeps within 120', () => {
    expect(copyName('Grund')).toBe('Grund (kopia)')
    const long = 'x'.repeat(120)
    expect(copyName(long)).toHaveLength(120)
    expect(copyName(long).endsWith(' (kopia)')).toBe(true)
  })
})

/** Visibility (spec 2026-08-28 §2.1): PATCH-only, closed list, provenance never writable. */
describe('program visibility', () => {
  it('is PATCH-only with a closed value list', async () => {
    const { PATCH_WRITABLE_FIELDS, PROGRAM_VISIBILITIES } = await import('../../server/program/validate')
    expect([...PROGRAM_VISIBILITIES]).toEqual(['private', 'public'])
    expect([...WRITABLE_FIELDS]).not.toContain('visibility')
    expect([...PATCH_WRITABLE_FIELDS]).toContain('visibility')
    expect([...PATCH_WRITABLE_FIELDS]).not.toContain('source_program_id')
    const ok = normalizeProgramPatch({ visibility: 'public' })
    expect(ok.ok && ok.value.visibility === 'public').toBe(true)
    for (const bad of ['PUBLIC', 'open', '', 1, null]) {
      const r = normalizeProgramPatch({ visibility: bad })
      expect(r.ok).toBe(false)
    }
    // create never accepts it: not on the create allow-list, and the normaliser ignores it
    const created = normalizeProgramInput({ name: 'X' })
    expect(created.ok && !('visibility' in created.value)).toBe(true)
  })
})
