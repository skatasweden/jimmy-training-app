import { describe, it, expect } from 'vitest'
import { EQUIPMENT, LOAD_TYPES, MOVEMENT_PATTERNS, normalizeExerciseInput, normalizeExercisePatch, normalizeVideoUrl, WRITABLE_FIELDS } from '../../server/exercise/validate'
import { pickAllowed } from '../../server/middleware/org-access'

/** server/exercise/validate.ts — the ONE normaliser for create + patch, closed lists mirrored by the DB CHECKs. */
describe('exercise validation', () => {
  it('closed lists match the migration', () => {
    expect(MOVEMENT_PATTERNS).toEqual(['squat', 'hinge', 'push_h', 'push_v', 'pull_h', 'pull_v', 'carry', 'core', 'locomotion', 'other'])
    expect(LOAD_TYPES).toEqual(['weight', 'bodyweight', 'time', 'distance', 'reps_only'])
    expect(EQUIPMENT).toContain('barbell')
    expect(EQUIPMENT).toContain('ski_erg')
  })

  it('create: trims, defaults, de-duplicates tags, drops empty tags', () => {
    const r = normalizeExerciseInput({ name: ' Marklyft ', equipment: ['barbell', 'barbell', ''], primary_muscles: [' hamstrings ', 'glutes', 'hamstrings'] })
    expect(r).toEqual({
      ok: true,
      value: {
        name: 'Marklyft', name_en: null, description: null, movement_pattern: 'other', load_type: 'weight',
        equipment: ['barbell'], primary_muscles: ['hamstrings', 'glutes'], secondary_muscles: [], video_url: null,
      },
    })
  })

  it('create: refuses with a fixed error string per field', () => {
    expect(normalizeExerciseInput(null)).toEqual({ ok: false, error: 'invalid_body' })
    expect(normalizeExerciseInput({})).toEqual({ ok: false, error: 'invalid_name' })
    expect(normalizeExerciseInput({ name: 'A', movement_pattern: 'x' })).toEqual({ ok: false, error: 'invalid_movement_pattern' })
    expect(normalizeExerciseInput({ name: 'A', load_type: 'x' })).toEqual({ ok: false, error: 'invalid_load_type' })
    expect(normalizeExerciseInput({ name: 'A', equipment: ['x'] })).toEqual({ ok: false, error: 'invalid_equipment' })
    expect(normalizeExerciseInput({ name: 'A', equipment: [1] })).toEqual({ ok: false, error: 'invalid_equipment' })
    expect(normalizeExerciseInput({ name: 'A', primary_muscles: new Array(21).fill('m').map((m, i) => m + i) })).toEqual({ ok: false, error: 'invalid_primary_muscles' })
    expect(normalizeExerciseInput({ name: 'A', name_en: 'e'.repeat(121) })).toEqual({ ok: false, error: 'invalid_name_en' })
  })

  it('video_url: https only, no credentials, bounded, normalised', () => {
    expect(normalizeVideoUrl(undefined)).toEqual({ ok: true, value: null })
    expect(normalizeVideoUrl('   ')).toEqual({ ok: true, value: null })
    expect(normalizeVideoUrl('https://youtu.be/x')).toEqual({ ok: true, value: 'https://youtu.be/x' })
    expect(normalizeVideoUrl('http://youtu.be/x')).toEqual({ ok: false, error: 'invalid_video_url' })
    expect(normalizeVideoUrl('https://user:pw@host/x')).toEqual({ ok: false, error: 'invalid_video_url' })
    expect(normalizeVideoUrl('javascript:alert(1)')).toEqual({ ok: false, error: 'invalid_video_url' })
    expect(normalizeVideoUrl('not a url')).toEqual({ ok: false, error: 'invalid_video_url' })
    expect(normalizeVideoUrl('https://h/' + 'a'.repeat(500))).toEqual({ ok: false, error: 'invalid_video_url' })
    expect(normalizeVideoUrl(42)).toEqual({ ok: false, error: 'invalid_video_url' })
  })

  it('patch: only present keys, name may not be cleared, nothing writable → no_valid_fields', () => {
    expect(normalizeExercisePatch({ name_en: '' })).toEqual({ ok: true, value: { name_en: null } })
    expect(normalizeExercisePatch({ name: ' ' })).toEqual({ ok: false, error: 'invalid_name' })
    expect(normalizeExercisePatch({})).toEqual({ ok: false, error: 'no_valid_fields' })
    expect(normalizeExercisePatch({ video_url: null })).toEqual({ ok: true, value: { video_url: null } })
    expect(normalizeExercisePatch({ load_type: 'time', equipment: [] })).toEqual({ ok: true, value: { load_type: 'time', equipment: [] } })
  })

  it('G5: WRITABLE_FIELDS excludes every server-owned column; pickAllowed drops them before validation', () => {
    for (const forbidden of ['id', 'org_id', 'slug', 'media', 'is_global', 'code', 'created_by', 'created_at', 'updated_at', 'deleted_at']) {
      expect(WRITABLE_FIELDS as readonly string[]).not.toContain(forbidden)
    }
    const picked = pickAllowed({ name: 'A', org_id: 'x', slug: 'y', media: {}, is_global: true, video_url: 'https://v' }, WRITABLE_FIELDS)
    expect(Object.keys(picked).sort()).toEqual(['name', 'video_url'])
  })
})
