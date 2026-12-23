import { describe, it, expect, beforeEach, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import i18n from '../../locales'
import type { Session } from '@/hooks/useSessions'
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
