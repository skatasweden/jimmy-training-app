import { describe, it, expect } from 'vitest'
import { decodeCursor, encodeCursor } from '../../server/social/posts'
import { excerptOf } from '../../server/social/notifications'
import { secondsBetween } from '../../server/social/stats'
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
  it('secondsBetween: whole seconds; null when a time is missing or the order is wrong', () => {
    expect(secondsBetween('2026-11-26T10:00:00Z', '2026-11-26T10:52:30Z')).toBe(3150)
    expect(secondsBetween(null, '2026-11-26T10:00:00Z')).toBeNull()
    expect(secondsBetween('2026-11-26T11:00:00Z', '2026-11-26T10:00:00Z')).toBeNull()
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
        { exercise: { id: 'a', name: 'Bänk' }, entered: { one_rm_kg: 90, source: 'entered', basis: null, measured_on: null, note: 'hemligt', updated_at: 'x' }, estimated: null, effective_one_rm_kg: 90, suggestion: null },
        { exercise: { id: 'b', name: 'Knäböj' }, entered: null, estimated: { one_rm_kg: 116.5, formula: 'epley', from: { weight_kg: 100, reps: 5, session_id: 's', date: 'd' }, alternatives: { brzycki: 1, lombardi: 1, oconner: 1 } }, effective_one_rm_kg: 116.5, suggestion: null },
      ],
      zones: [],
    }
    const pub = publicAbilities(a)
    expect(JSON.stringify(pub)).not.toMatch(/privat|hemligt|suggestion|session_id/)
    expect(pub.metrics.max_hr_bpm).toEqual({ value: 190, measured_on: null })
    expect(bestLifts(a)).toEqual([{ exercise: { id: 'b', name: 'Knäböj' }, one_rm_kg: 116.5, from: { weight_kg: 100, reps: 5, date: 'd' } }])
  })
})
