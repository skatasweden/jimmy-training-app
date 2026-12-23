import { describe, it, expect, beforeEach, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import i18n from '../../locales'
import type { Session, SetLog } from '@/hooks/useSessions'
import type { Prescription } from '@/hooks/useWorkouts'
import { SessionRecord } from './SessionRecord'

const session = (over: Partial<Session> = {}): Session => ({
  id: 's1', org_id: 'o1', athlete_user_id: 'u1', assignment_id: null, program_day_id: null, plan_item_id: null, workout_id: 'w1', status: 'completed',
  started_at: '2026-11-26T08:00:00Z', completed_at: '2026-11-26T09:00:00Z', athlete_notes: 'Knät kändes', rpe_session: 8, corrects_session_id: null, is_test: false,
  workout: { id: 'w1', name: 'Ben', slug: 'ben', description: null, est_duration_min: null }, day: null, program: null,
  summary: { rows_total: 1, rows_logged: 1, done: 1, adjusted: 0, skipped: 0 }, athlete: { user_id: 'u1', display_name: 'Alva' }, created_at: '', updated_at: '',
  workout_cover_url: null,
  snapshot: {
    workout: { id: 'w1', name: 'Ben', slug: 'ben', description: null, est_duration_min: null },
    rows: [{ position: 0, workout_exercise_id: 'we1', exercise_id: 'ex1', exercise: { id: 'ex1', name: 'Knäböj', load_type: 'weight', movement_pattern: 'squat' }, superset_group: null, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] } }],
    day: null, program: null, abilities: null,
  },
  logs: [], progress: [{ position: 0, sets_planned: 1, sets_logged: 1, outcome: 'done' }],
  coach: { steps: [], totals: { steps: 0, timed_steps: 0, work_s: 0, rest_s: 0, estimated_s: 0 }, warnings: [] },
  previous: {},
  post: { description: 'Tunga ben idag', created_at: '', updated_at: '' },
  media: [
    { id: 'm1', session_id: 's1', exercise_id: null, kind: 'image', mime: 'image/jpeg', size_bytes: 10, position: 0, url: 'https://x/a.jpg', poster_url: null, created_at: '' },
    { id: 'm2', session_id: 's1', exercise_id: 'ex1', kind: 'video', mime: 'video/mp4', size_bytes: 10, position: 1, url: 'https://x/b.mp4', poster_url: 'https://x/b.jpg', created_at: '' },
  ],
  ...over,
} as Session)

const log = (set_number: number, over: Partial<SetLog> = {}): SetLog => ({
  id: `l${over.position ?? 0}-${set_number}`, exercise_id: 'ex1', workout_exercise_id: 'we1', position: 0, set_number, outcome: 'done',
  reps: null, weight_kg: null, time_s: null, distance_m: null, calories: null, rpe: null, rir: null, adjustment_note: null, prescribed: null, logged_at: '', ...over,
})

/** What the person really did, set by set — also when it all went as planned (bug 49). */
describe('SessionRecord — the sets that were done', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv') })
  const base = session()
  const done = (prescription: Prescription, logs: SetLog[], outcome: 'done' | 'adjusted' = 'done') => session({
    snapshot: { ...base.snapshot, rows: [{ ...base.snapshot.rows[0]!, prescription }] }, logs,
    progress: [{ position: 0, sets_planned: prescription.sets.length, sets_logged: logs.length, outcome }],
  })
  const three = (set: Prescription['sets'][number]): Prescription => ({ sets: [set, set, set] })
  const lines = () => within(screen.getByTestId('record-sets')).getAllByRole('listitem').map((li) => li.textContent)

  it('kilos left empty in the plan: a row that is "Klar" still says what was lifted, equal sets on one line', () => {
    render(<SessionRecord session={done(three({ reps: 8, load: { kind: 'free' } }), [1, 2, 3].map((n) => log(n, { reps: 8, weight_kg: 60 })))} />)
    expect(screen.getByText('Klar')).toBeTruthy()
    expect(lines()).toEqual(['Set 1–3 8 × 60 kg'])
  })

  it('sets that differ get a line each, the numbers written the Swedish way, with RPE and RIR', () => {
    render(<SessionRecord session={done(three({ reps_range: { min: 8, max: 12 }, load: { kind: 'free' } }), [
      log(1, { reps: 12, weight_kg: 60 }), log(2, { reps: 11, weight_kg: 62.5, rpe: 8.5 }), log(3, { reps: 11, weight_kg: 62.5, rpe: 8.5, rir: 1 }),
    ])} />)
    expect(lines()).toEqual(['Set 1 12 × 60 kg', 'Set 2 11 × 62,5 kg · RPE 8,5', 'Set 3 11 × 62,5 kg · RPE 8,5 · RIR 1'])
  })

  it('a changed row: the skipped set says so, minutes read as minutes', () => {
    render(<SessionRecord session={done(three({ time_s: 1200, load: { kind: 'zone', value: 2 } }), [
      log(1, { time_s: 1500, outcome: 'adjusted' }), log(2, { time_s: 1200 }), log(3, { outcome: 'skipped' }),
    ], 'adjusted')} />)
    expect(lines()).toEqual(['Set 1 25 min', 'Set 2 20 min', 'Set 3 Hoppade över'])
  })

  it('only reps: they are called reps', () => {
    render(<SessionRecord session={done({ sets: [{ reps: 5, max: 'reps', load: { kind: 'bodyweight' } }] }, [log(1, { reps: 12 })])} />)
    expect(lines()).toEqual(['Set 1 12 reps'])
  })

  it('intervals done exactly as planned are not listed one by one: the plan line already says them', () => {
    const bout = [{ time_s: 300, load: { kind: 'zone' as const, value: 2 } }, { time_s: 30, load: { kind: 'zone' as const, value: 4 } }]
    render(<SessionRecord session={done({ sets: [...bout, ...bout] }, [300, 30, 300, 30].map((time_s, i) => log(i + 1, { time_s })))} />)
    expect(screen.getByText('Klar')).toBeTruthy()
    expect(screen.queryByTestId('record-sets')).toBeNull()
  })

  it('a superset is one group: its rounds and rests, what was done under each exercise', () => {
    const row = (position: number, name: string, rest_s: number) => ({ ...base.snapshot.rows[0]!, position, exercise_id: `ex${position}`, exercise: { ...base.snapshot.rows[0]!.exercise, id: `ex${position}`, name }, superset_group: 'A', prescription: { ...three({ reps: 3, load: { kind: 'free' } }), rest_s } })
    render(<SessionRecord session={session({
      snapshot: { ...base.snapshot, rows: [row(0, 'Frontböj', 0), row(1, 'Knäböj', 60)] },
      logs: [...[1, 2, 3].map((n) => log(n, { reps: 3, weight_kg: 80 })), ...[1, 2, 3].map((n) => log(n, { position: 1, reps: 3, weight_kg: n < 3 ? 100 : 105 }))],
      progress: [0, 1].map((position) => ({ position, sets_planned: 3, sets_logged: 3, outcome: 'done' as const })),
    })} />)
    const group = within(screen.getByTestId('record-superset'))
    expect(group.getByText('Superset · 3 varv')).toBeTruthy()
    expect(group.getAllByTestId('block-rest').map((li) => li.textContent)).toEqual(['direkt till', 'vila 60 s efter varvet'])
    expect(group.getAllByTestId('record-sets').map((ul) => within(ul).getAllByRole('listitem').map((li) => li.textContent))).toEqual([['Set 1–3 3 × 80 kg'], ['Set 1–2 3 × 100 kg', 'Set 3 3 × 105 kg']])
  })

  it("shows the coach's note on the exercise (bug 54)", () => {
    render(<SessionRecord session={done({ ...three({ reps: 5, load: { kind: 'free' } }), notes: 'Pausa 2 s i botten' }, [])} />)
    expect(screen.getByText('Pausa 2 s i botten')).toBeTruthy()
  })
})

describe('SessionRecord — a block with a clock', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv') })
  const base = session()
  const ex = (position: number, name: string, superset_group: string | null) => ({ ...base.snapshot.rows[0]!, position, workout_exercise_id: `we${position}`, exercise_id: `ex${position}`, exercise: { ...base.snapshot.rows[0]!.exercise, id: `ex${position}`, name }, superset_group })
  const wod = (over: Partial<Session> = {}) => session({
    snapshot: { ...base.snapshot, rows: [ex(0, 'Knäböj', null), ex(1, 'Marklyft', 'A'), ex(2, 'Boxhopp', 'A')], blocks: { A: { format: 'for_time', time_cap_s: 600 } } },
    progress: [0, 1, 2].map((position) => ({ position, sets_planned: 1, sets_logged: 1, outcome: 'done' as const })),
    ...over,
  })

  it('is one entry with its score; the straight rows stay as they were', () => {
    render(<SessionRecord session={wod({ block_results: { A: { time_s: 452, level: 'rx', note: 'Obrutet' } } })} />)
    const block = screen.getByTestId('record-block')
    expect(within(block).getByText('På tid · tidstak 10 min')).toBeTruthy()
    expect(within(block).getByTestId('record-score').textContent).toBe('7:32 · Rx')
    expect(within(block).getByText('Obrutet')).toBeTruthy()
    expect(within(block).queryByText('Knäböj')).toBeNull()
    expect(screen.getByText('Knäböj')).toBeTruthy()
  })

  it('without a result it says so — never a time of zero', () => {
    render(<SessionRecord session={wod({ progress: [0, 1, 2].map((position) => ({ position, sets_planned: 1, sets_logged: 0, outcome: 'skipped' as const })) })} />)
    expect(screen.getByTestId('record-score').textContent).toBe(i18n.t('sessions:verdict.skipped'))
  })

  describe('the kilos that were used (bug 52)', () => {
    const withLoad = (load: Prescription['sets'][number]['load'], women: { kg: number } | undefined, logs: SetLog[], variant?: 'men' | 'women') => {
      const row = { ...ex(1, 'Marklyft', 'A'), prescription: { sets: [{ reps: 10, load, ...(women ? { women } : {}) }] } }
      return wod({
        snapshot: { ...base.snapshot, rows: [row], blocks: { A: { format: 'for_time', time_cap_s: 600 } } }, logs,
        progress: [{ position: 1, sets_planned: 1, sets_logged: logs.length, outcome: 'done' }],
        block_results: { A: { time_s: 452, ...(variant ? { variant } : {}) } },
      })
    }
    const used = () => screen.queryByTestId('record-weight')?.textContent ?? null
    const at = (n: number, weight_kg: number | null, load: Prescription['sets'][number]['load'], over: Partial<SetLog> = {}) => log(n, { position: 1, reps: 10, weight_kg, prescribed: { reps: 10, load }, ...over })

    it('any weight in the plan: the one that was used is said', () => {
      const free = { kind: 'free' as const, text: 'valfri vikt' }
      render(<SessionRecord session={withLoad(free, undefined, [at(1, 24, free), at(2, 24, free)])} />)
      expect(used()).toBe('Vikten blev 24 kg')
    })

    it('another weight than the planned one, changed on the way: each one once; a skipped set says nothing', () => {
      const kg = { kind: 'kg' as const, value: 43 }
      render(<SessionRecord session={withLoad(kg, undefined, [at(1, 35, kg), at(2, 35, kg), at(3, 37.5, kg), at(4, null, kg, { outcome: 'skipped' })])} />)
      expect(used()).toBe('Vikten blev 35/37,5 kg')
    })

    it('exactly the planned kilos are not said twice — but a pair is, when nobody said which', () => {
      const kg = { kind: 'kg' as const, value: 43 }
      const { unmount } = render(<SessionRecord session={withLoad(kg, undefined, [at(1, 43, kg)])} />)
      expect(used()).toBeNull()
      unmount()
      const pair = { prescribed: { reps: 10, load: kg, women: { kg: 30 } } }
      render(<SessionRecord session={withLoad(kg, { kg: 30 }, [at(1, 43, kg, pair)])} />)
      expect(used()).toBe('Vikten blev 43 kg')
    })
  })
})

/** The record in Historik (social 2026-11-26 §5.4): the post's description and the session's media. */
describe('SessionRecord — the post and its media', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv') })

  it('shows the description, every image/video (a video plays inline with its poster, the exercise named) and the note as secret', () => {
    render(<SessionRecord session={session()} />)
    expect(screen.getByTestId('record-description').textContent).toBe('Tunga ben idag')
    const items = within(screen.getByTestId('media-gallery')).getAllByTestId('gallery-item')
    expect(items.map((i) => i.getAttribute('data-kind'))).toEqual(['image', 'video'])
    const video = items[1]!.querySelector('video')!
    expect(video.getAttribute('poster')).toBe('https://x/b.jpg')
    expect(within(items[1]!).getByText('Knäböj')).toBeTruthy()
    expect(screen.getByText('Hemlig anteckning')).toBeTruthy()
  })

  it('a video starts from our play button, full screen: the gallery itself never shows native controls', () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve())
    render(<SessionRecord session={session()} />)
    const item = within(screen.getByTestId('media-gallery')).getAllByTestId('gallery-item')[1]!
    expect(item.querySelector('video')!.hasAttribute('controls')).toBe(false)
    fireEvent.click(within(item).getByRole('button', { name: 'Spela filmen' }))
    const viewer = screen.getByTestId('media-viewer')
    const video = viewer.querySelector('video')!
    expect(video.hasAttribute('controls')).toBe(true)
    expect(video.className).toContain('object-contain')
    expect(play).toHaveBeenCalledTimes(1)
    play.mockRestore()
  })

  it('a mouse can reach every item: the dots are buttons, the arrows step through (the phone swipes)', () => {
    render(<SessionRecord session={session()} />)
    const gallery = screen.getByTestId('media-gallery')
    const dots = within(within(gallery).getByTestId('gallery-dots')).getAllByRole('button')
    expect(dots.map((d) => d.getAttribute('aria-label'))).toEqual(['Visa 1 av 2', 'Visa 2 av 2'])
    expect(dots[0]!.getAttribute('aria-current')).toBe('true')
    expect(within(gallery).queryByTestId('gallery-prev')).toBeNull() // nothing before the first
    fireEvent.click(within(gallery).getByRole('button', { name: 'Nästa' }))
    expect(dots[1]!.getAttribute('aria-current')).toBe('true')
    expect(within(gallery).queryByTestId('gallery-next')).toBeNull()
    fireEvent.click(dots[0]!)
    expect(dots[0]!.getAttribute('aria-current')).toBe('true')
  })

  it('a video fills the square like an image does; full screen shows the whole frame', () => {
    render(<SessionRecord session={session()} />)
    const video = within(screen.getByTestId('media-gallery')).getAllByTestId('gallery-item')[1]!.querySelector('video')!
    expect(video.className).toContain('object-cover')
  })

  it('every image loads at once — no lazy loading, the first one is in view', () => {
    render(<SessionRecord session={session()} />)
    const img = within(screen.getByTestId('media-gallery')).getAllByTestId('gallery-item')[0]!.querySelector('img')!
    expect(img.getAttribute('loading')).toBeNull()
  })

  it('without a post or media nothing extra is drawn', () => {
    render(<SessionRecord session={session({ post: null, media: [] })} />)
    expect(screen.queryByTestId('record-description')).toBeNull()
    expect(screen.queryByTestId('media-gallery')).toBeNull()
  })
})
