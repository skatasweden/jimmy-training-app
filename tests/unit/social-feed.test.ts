import { describe, it, expect } from 'vitest'
import { decodeCursor, encodeCursor } from '../../server/social/posts'
import { excerptOf } from '../../server/social/notifications'
import { PAUSE_S, trainingSeconds } from '../../server/social/stats'
import { normalizeCommentBody } from '../../server/social/reactions'
import { bestLifts, publicAbilities } from '../../server/social/profile'
import type { AbilitiesDto } from '../../server/ability/read'

describe('feed cursor', () => {
  it('round-trips the published_at the DB wrote (microseconds, offset) and the id', () => {
    const id = '6dc4b909-823a-4964-957f-293273e56fa7'
    const c = encodeCursor('2026-11-26T16:59:58.465276+00:00', id)
    expect(c).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(decodeCursor(c)).toEqual({ ok: true, value: { publishedAt: '2026-11-26T16:59:58.465276+00:00', id } })
  })
  it('no cursor = the first page; anything we did not make is invalid_cursor', () => {
    expect(decodeCursor(undefined)).toEqual({ ok: true, value: null })
    expect(decodeCursor('')).toEqual({ ok: true, value: null })
    for (const bad of ['nope', btoa('[1,2]'), btoa(JSON.stringify(['x', 'y'])), btoa(JSON.stringify(['2026-11-26T00:00:00Z",session_id.gt.0', '6dc4b909-823a-4964-957f-293273e56fa7']))]) {
      expect(decodeCursor(bad)).toEqual({ ok: false, error: 'invalid_cursor' })
    }
  })
})

describe('stats + comments + profile helpers', () => {
  it('a free post is named in a notification by the start of its text, on one line, cut at a word', () => {
    expect(excerptOf(null)).toBeNull()
    expect(excerptOf('   ')).toBeNull()
    expect(excerptOf('Ny  skidsäsong\nimorgon!')).toBe('Ny skidsäsong imorgon!')
    const long = 'Idag var det kallt men fint i spåret och jag hann med tre varv innan solen gick ner bakom berget'
    const cut = excerptOf(long)!
    expect(cut.endsWith('…')).toBe(true)
    expect(cut.length).toBeLessThanOrEqual(81)
    expect(long.startsWith(cut.slice(0, -1))).toBe(true)
    expect(cut.slice(0, -1).endsWith(' ')).toBe(false)
  })
  it('trainingSeconds: start to finish, whole seconds; null when a time is missing or the order is wrong', () => {
    const logs = [{ logged_at: '2026-11-26T10:05:00Z', time_s: null }, { logged_at: '2026-11-26T10:12:00Z', time_s: null }, { logged_at: '2026-11-26T10:20:00Z', time_s: null }, { logged_at: '2026-11-26T10:40:00Z', time_s: null }]
    expect(trainingSeconds('2026-11-26T10:00:00Z', '2026-11-26T10:52:30Z', logs)).toBe(3150)
    expect(trainingSeconds('2026-11-26T10:00:00Z', '2026-11-26T10:20:00Z', [])).toBe(1200)
    expect(trainingSeconds(null, '2026-11-26T10:00:00Z', [])).toBeNull()
    expect(trainingSeconds('2026-11-26T10:00:00Z', null, [])).toBeNull()
    expect(trainingSeconds('2026-11-26T11:00:00Z', '2026-11-26T10:00:00Z', [])).toBeNull()
  })
  it('trainingSeconds: a session started one day and trained the next counts only the training', () => {
    const logs = [{ logged_at: '2026-11-26T09:00:00Z', time_s: null }, { logged_at: '2026-11-26T09:05:00Z', time_s: null }, { logged_at: '2026-11-26T09:30:00Z', time_s: null }]
    expect(trainingSeconds('2026-11-25T08:00:00Z', '2026-11-26T09:32:00Z', logs)).toBe(32 * 60)
  })
  it('trainingSeconds: a finish tapped the next day, or a long break in the middle, is cut out', () => {
    const logs = [{ logged_at: '2026-11-26T10:05:00Z', time_s: null }, { logged_at: '2026-11-26T10:40:00Z', time_s: null }]
    // 10:00 → 10:05 counts, 10:05 → 10:40 (35 min, no set) is a pause, 10:40 → the next day is a pause
    expect(trainingSeconds('2026-11-26T10:00:00Z', '2026-11-27T08:00:00Z', logs)).toBe(5 * 60)
    expect(trainingSeconds('2026-11-26T10:00:00Z', '2026-11-27T08:00:00Z', [])).toBe(0)
  })
  it('trainingSeconds: a stretch of PAUSE_S still counts; a long timed set is training, not a pause', () => {
    expect(PAUSE_S).toBe(30 * 60)
    expect(trainingSeconds('2026-11-26T10:00:00Z', '2026-11-26T10:30:00Z', [])).toBe(PAUSE_S)
    // a 60-minute run logged once at its end
    expect(trainingSeconds('2026-11-26T10:00:00Z', '2026-11-26T11:02:00Z', [{ logged_at: '2026-11-26T11:00:00Z', time_s: 3600 }])).toBe(62 * 60)
    // after a night away, a 10-minute set logged at its end counts its own 10 minutes
    expect(trainingSeconds('2026-11-25T20:00:00Z', '2026-11-26T09:01:00Z', [{ logged_at: '2026-11-26T09:00:00Z', time_s: 600 }])).toBe(11 * 60)
  })
  it('trainingSeconds: logs out of order or outside the session are sorted and kept inside it', () => {
    const logs = [{ logged_at: '2026-11-26T10:20:00Z', time_s: null }, { logged_at: '2026-11-26T10:05:00Z', time_s: null }, { logged_at: 'not a time', time_s: null }]
    expect(trainingSeconds('2026-11-26T10:00:00Z', '2026-11-26T10:22:00Z', logs)).toBe(22 * 60)
  })
  it('a comment is a trimmed string of 1–500 characters', () => {
    expect(normalizeCommentBody({ body: '  Bra!  ' })).toEqual({ ok: true, value: 'Bra!' })
    expect(normalizeCommentBody({ body: '   ' })).toEqual({ ok: false, error: 'invalid_comment' })
    expect(normalizeCommentBody({ body: 'x'.repeat(501) })).toEqual({ ok: false, error: 'invalid_comment' })
    expect(normalizeCommentBody({ body: 3 })).toEqual({ ok: false, error: 'invalid_comment' })
    expect(normalizeCommentBody(null)).toEqual({ ok: false, error: 'invalid_body' })
  })
  it('a follower sees the abilities without notes or suggestions, and the best estimated lifts heaviest first', () => {
    const a: AbilitiesDto = {
      metrics: {
        max_hr_bpm: { value: 190, source: 'entered', measured_on: null, note: 'privat', updated_at: 'x' },
        ftp_w: null, threshold_pace_s_per_km: null, vo2max: null, body_weight_kg: null,
      },
      exercises: [
        { exercise: { id: 'a', name: 'Bänk' }, entered: { one_rm_kg: 90, source: 'entered', basis: null, measured_on: null, note: 'hemligt', updated_at: 'x' }, estimated: null, effective_one_rm_kg: 90, in_use_one_rm_kg: 90, suggestion: null },
        { exercise: { id: 'b', name: 'Knäböj' }, entered: null, estimated: { one_rm_kg: 116.5, formula: 'epley', from: { weight_kg: 100, reps: 5, session_id: 's', date: 'd' }, alternatives: { brzycki: 1, lombardi: 1, oconner: 1 } }, effective_one_rm_kg: 116.5, in_use_one_rm_kg: null, suggestion: null },
      ],
      zones: [],
    }
    const pub = publicAbilities(a)
    expect(JSON.stringify(pub)).not.toMatch(/privat|hemligt|suggestion|session_id/)
    expect(pub.metrics.max_hr_bpm).toEqual({ value: 190, measured_on: null })
    expect(bestLifts(a)).toEqual([{ exercise: { id: 'b', name: 'Knäböj' }, one_rm_kg: 116.5, from: { weight_kg: 100, reps: 5, date: 'd' } }])
  })
})
