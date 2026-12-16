import { describe, it, expect } from 'vitest'
import { hasVideo, parseHasVideo, toExerciseCompact } from '../../server/exercise/read'
import type { ExerciseDto } from '../../server/exercise/shared'

const ex = (over: Partial<ExerciseDto> = {}): ExerciseDto => ({
  id: 'e1', org_id: null, slug: 'knaboj', name: 'Knäböj', name_en: 'Back squat', translations: { en: { name: 'Back squat' }, fi: { name: 'Takakyykky' } },
  description: 'Lång beskrivning', movement_pattern: 'squat', primary_muscles: ['quads'], secondary_muscles: [], equipment: ['barbell'], load_type: 'weight',
  video_url: null, media: { image: null, video: null }, code: null, created_by: null, created_at: '', updated_at: '', ...over,
})

/** 1.12.0 — the short form of an exercise and the video filter (server/exercise/read.ts). */
describe('exercise read — compact and video', () => {
  it('compact keeps id, name, movement_pattern, load_type and equipment — nothing else', () => {
    expect(toExerciseCompact(ex())).toEqual({ id: 'e1', name: 'Knäböj', movement_pattern: 'squat', load_type: 'weight', equipment: ['barbell'] })
  })
  it('the name in the asked language, else English, else the Swedish original', () => {
    expect(toExerciseCompact(ex(), 'fi').name).toBe('Takakyykky')
    expect(toExerciseCompact(ex(), 'de').name).toBe('Back squat')
    expect(toExerciseCompact(ex(), 'sv').name).toBe('Knäböj')
    expect(toExerciseCompact(ex({ translations: {} }), 'fi').name).toBe('Knäböj')
  })
  it('a video is an uploaded clip or a link', () => {
    expect(hasVideo(ex())).toBe(false)
    expect(hasVideo(ex({ video_url: 'https://example.com/x' }))).toBe(true)
    expect(hasVideo(ex({ media: { image: null, video: { mime: 'video/mp4', size_bytes: 1 } } }))).toBe(true)
  })
  it('has_video is "true" or "false"; anything else is no filter', () => {
    expect(parseHasVideo('true')).toBe(true)
    expect(parseHasVideo('false')).toBe(false)
    expect(parseHasVideo('yes')).toBeUndefined()
    expect(parseHasVideo(undefined)).toBeUndefined()
  })
})
