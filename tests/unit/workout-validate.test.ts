import { describe, it, expect } from 'vitest'
import { normalizeRows, normalizeWorkoutInput, normalizeWorkoutPatch, ROW_WRITABLE_FIELDS, ROWS_MAX, WRITABLE_FIELDS } from '../../server/workout/validate'
import { copyName } from '../../server/workout/duplicate'
import { OBJECT_REGISTRY, pickAllowed } from '../../server/middleware/org-access'

const EX_A = '11111111-1111-4111-8111-111111111111'
const EX_B = '22222222-2222-4222-8222-222222222222'
const ROW_1 = '33333333-3333-4333-8333-333333333333'
const P = { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }

/** server/workout/validate.ts — meta + rows normalisers (slice 4). */
describe('workout validation', () => {
  it('G5 allow-lists exclude every server-owned column', () => {
    expect(WRITABLE_FIELDS).toEqual(['name', 'description', 'est_duration_min', 'tags', 'translations'])
    for (const owned of ['id', 'org_id', 'slug', 'cover', 'created_by', 'created_at', 'updated_at', 'deleted_at', 'rows']) expect(WRITABLE_FIELDS as readonly string[]).not.toContain(owned)
    expect(ROW_WRITABLE_FIELDS).toEqual(['id', 'exercise_id', 'superset_group', 'prescription'])
    for (const owned of ['workout_id', 'position', 'progression']) expect(ROW_WRITABLE_FIELDS as readonly string[]).not.toContain(owned)
    expect(OBJECT_REGISTRY.workout).toEqual({ table: 'workouts', orgColumn: 'org_id' })
    expect(pickAllowed({ name: 'x', org_id: 'y', slug: 'z', deleted_at: 'now' }, WRITABLE_FIELDS)).toEqual({ name: 'x' })
  })

  it('create: trims, applies defaults, validates duration and tags', () => {
    expect(normalizeWorkoutInput({ name: '  Pass A  ', tags: [' styrka ', 'styrka', ''], est_duration_min: 45 })).toEqual({
      ok: true, value: { name: 'Pass A', description: null, est_duration_min: 45, tags: ['styrka'], translations: {} },
    })
    expect(normalizeWorkoutInput({ name: '' })).toEqual({ ok: false, error: 'invalid_name' })
    expect(normalizeWorkoutInput({ name: 'x'.repeat(121) })).toEqual({ ok: false, error: 'invalid_name' })
    expect(normalizeWorkoutInput({ name: 'A', est_duration_min: 0 })).toEqual({ ok: false, error: 'invalid_est_duration_min' })
    expect(normalizeWorkoutInput({ name: 'A', est_duration_min: 601 })).toEqual({ ok: false, error: 'invalid_est_duration_min' })
    expect(normalizeWorkoutInput({ name: 'A', est_duration_min: '45' })).toEqual({ ok: false, error: 'invalid_est_duration_min' })
    expect(normalizeWorkoutInput({ name: 'A', est_duration_min: null }).ok).toBe(true)
    expect(normalizeWorkoutInput({ name: 'A', tags: 'styrka' })).toEqual({ ok: false, error: 'invalid_tags' })
    expect(normalizeWorkoutInput({ name: 'A', tags: ['x'.repeat(41)] })).toEqual({ ok: false, error: 'invalid_tags' })
    expect(normalizeWorkoutInput({ name: 'A', description: 'x'.repeat(4001) })).toEqual({ ok: false, error: 'invalid_description' })
  })

  it('patch: only present keys; name cannot be cleared; nothing → no_valid_fields', () => {
    expect(normalizeWorkoutPatch({ description: '' })).toEqual({ ok: true, value: { description: null } })
    expect(normalizeWorkoutPatch({ name: '   ' })).toEqual({ ok: false, error: 'invalid_name' })
    expect(normalizeWorkoutPatch({ est_duration_min: null })).toEqual({ ok: true, value: { est_duration_min: null } })
    expect(normalizeWorkoutPatch({})).toEqual({ ok: false, error: 'no_valid_fields' })
  })

  it('rows: position from index, ids optional + uuid-shaped + unique, superset upper-cased, prescription validated', () => {
    const r = normalizeRows([
      { exercise_id: EX_A.toUpperCase(), superset_group: ' a ', prescription: P },
      { id: ROW_1, exercise_id: EX_B, prescription: P, superset_group: '' },
    ])
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value[0]).toEqual({ exercise_id: EX_A, position: 0, superset_group: 'A', prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] } })
      expect(r.value[1]).toEqual({ id: ROW_1, exercise_id: EX_B, position: 1, superset_group: null, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] } })
    }
    expect(normalizeRows('nope')).toMatchObject({ ok: false, error: 'invalid_rows' })
    expect(normalizeRows([{ exercise_id: 'not-a-uuid', prescription: P }])).toMatchObject({ ok: false, error: 'invalid_exercise' })
    expect(normalizeRows([{ id: 'x', exercise_id: EX_A, prescription: P }])).toMatchObject({ ok: false, error: 'invalid_row_id' })
    expect(normalizeRows([{ id: ROW_1, exercise_id: EX_A, prescription: P }, { id: ROW_1, exercise_id: EX_B, prescription: P }])).toMatchObject({ ok: false, error: 'invalid_row_id' })
    expect(normalizeRows([{ exercise_id: EX_A, superset_group: 'A-1', prescription: P }])).toMatchObject({ ok: false, error: 'invalid_superset_group' })
    expect(normalizeRows([{ exercise_id: EX_A, superset_group: 'ABCDEFGHI', prescription: P }])).toMatchObject({ ok: false, error: 'invalid_superset_group' })
    expect(normalizeRows([{ exercise_id: EX_A }])).toMatchObject({ ok: false, error: 'invalid_sets' })
    expect(normalizeRows([{ exercise_id: EX_A, prescription: { sets: [{ reps: 5, load: { kind: 'lbs' } }] } }])).toMatchObject({ ok: false, error: 'invalid_load' })
    expect(normalizeRows(Array.from({ length: ROWS_MAX + 1 }, () => ({ exercise_id: EX_A, prescription: P })))).toMatchObject({ ok: false, error: 'invalid_rows' })
    expect(normalizeRows([])).toEqual({ ok: true, value: [] })
  })

  it('a refused row list says which row, set and field is wrong', () => {
    const at = (rows: unknown) => {
      const r = normalizeRows(rows)
      return r.ok ? 'ok' : r.message
    }
    const good = { exercise_id: EX_A, prescription: P }
    expect(at([good, good, { exercise_id: EX_B, prescription: { sets: [P.sets[0], { reps: '5' }] } }])).toBe('rows[2].prescription.sets[1].reps: a whole number, 1–999.')
    for (const superset_group of ['Superset A', 1]) {
      expect(at([good, { ...good, superset_group }])).toBe('rows[1].superset_group: 1–8 letters or digits, the same on every row of the superset, e.g. "A".')
    }
    expect(at([good, { ...good, exercise_id: 'front squat' }])).toBe('rows[1].exercise_id: the id of an exercise.')
    expect(at([{ ...good, id: 'x' }])).toBe('rows[0].id: the id of a row of this workout, once; leave it out for a new row.')
    expect(at([good, 'x'])).toBe('rows[1]: an object with exercise_id and prescription.')
    expect(at('nope')).toBe('rows: a list of at most 60 rows.')
  })

  it('copyName appends " (kopia)" and never exceeds 120 chars', () => {
    expect(copyName('Pass A')).toBe('Pass A (kopia)')
    const long = copyName('x'.repeat(120))
    expect(long.length).toBe(120)
    expect(long.endsWith(' (kopia)')).toBe(true)
  })
})
