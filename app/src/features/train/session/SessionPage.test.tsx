import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../../../locales'
import type { Session } from '@/hooks/useSessions'

let session: Session
const verdicts: unknown[] = []
const completed: unknown[] = []
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'athlete' }) }))
vi.mock('@/hooks/useFavorites', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useFavorites')>()
  return { ...mod, useMyFavorites: () => ({ data: [], isLoading: false, isError: false }), useToggleFavorite: () => ({ isPending: false, mutateAsync: async () => ({ favorite: true }) }) }
})
vi.mock('@/hooks/useSessions', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useSessions')>()
  return {
    ...mod,
    useSession: () => ({ data: session, isLoading: false, isError: false }),
    useRecordVerdict: () => ({ isPending: false, mutateAsync: async (p: unknown) => { verdicts.push(p); return session } }),
    useCompleteSession: () => ({ isPending: false, mutateAsync: async (p: unknown) => { completed.push(p); return session } }),
    useAbandonSession: () => ({ isPending: false, mutateAsync: async () => session }),
  }
})
vi.mock('@/hooks/useExercises', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useExercises')>()
  return {
    ...mod,
    useExercise: () => ({ data: { id: 'ex1', description: 'Djupt, kontrollerat.', video_url: 'https://youtu.be/x', media: { image: null, video: null } }, isLoading: false }),
    useExerciseMediaUrls: () => ({ data: undefined }),
  }
})

import { SessionPage } from './SessionPage'

const base = (): Session => ({
  id: 's1', org_id: 'o1', athlete_user_id: 'u1', assignment_id: 'a1', program_day_id: 'd1', plan_item_id: 'd1', workout_id: 'w1', status: 'in_progress', started_at: '2026-08-19T10:00:00Z', completed_at: null,
  athlete_notes: null, rpe_session: null, corrects_session_id: null,
  workout: { id: 'w1', name: 'Pass A', slug: 'pass-a', description: null, est_duration_min: 45 },
  day: { id: 'd1', label: 'Dag 1 — Ben', notes: 'Lugnt tempo.', sequence_index: 1, week_number: null, weekday: null, is_optional: false, plan_item_id: null, plan_position: null },
  program: { id: 'p1', name: 'Grund', schedule_mode: 'sequence' },
  summary: { rows_total: 2, rows_logged: 0, done: 0, adjusted: 0, skipped: 0 }, athlete: { user_id: 'u1', display_name: 'Alva' }, created_at: '', updated_at: '',
  snapshot: {
    workout: { id: 'w1', name: 'Pass A', slug: 'pass-a', description: null, est_duration_min: 45 },
    rows: [
      { position: 0, workout_exercise_id: 'we1', exercise_id: 'ex1', exercise: { id: 'ex1', name: 'Knäböj', load_type: 'weight', movement_pattern: 'squat' }, superset_group: null, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 5, load: { kind: 'kg', value: 80 } }] } },
      { position: 1, workout_exercise_id: 'we2', exercise_id: 'ex2', exercise: { id: 'ex2', name: 'Utfall', load_type: 'bodyweight', movement_pattern: 'squat' }, superset_group: 'A', prescription: { sets: [{ reps: 10, load: { kind: 'bodyweight' } }] } },
    ],
    day: { id: 'd1', label: 'Dag 1 — Ben', notes: 'Lugnt tempo.', sequence_index: 1, week_number: null, weekday: null, is_optional: false, plan_item_id: null, plan_position: null },
    program: { id: 'p1', name: 'Grund', schedule_mode: 'sequence' },
  },
  logs: [],
  workout_cover_url: null,
})

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/o/o1/train/session/s1']}>
      <Routes>
        <Route path="/o/o1/train/session/:sessionId" element={<SessionPage />} />
        <Route path="/o/o1/train" element={<p>today page</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('SessionPage (slice 7)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); session = base(); verdicts.length = 0; completed.length = 0 })

  it('renders the snapshot: title, program, day note, rows with prescription summary and "—" verdicts, ghost "Slutför passet"', () => {
    renderPage()
    expect(screen.getByRole('heading', { name: 'Dag 1 — Ben' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Spara som favorit' }).getAttribute('aria-pressed')).toBe('false') // slice 7b star in the header
    expect(screen.getByText(/Grund · Pass A · Startat/)).toBeTruthy()
    expect(screen.getByText('Lugnt tempo.')).toBeTruthy()
    expect(screen.queryByTestId('cover-hero')).toBeNull() // slice 3b: no hero without a cover
    const rows = screen.getAllByTestId('session-row')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText('Knäböj')).toBeTruthy()
    expect(within(rows[0]).getByText('2 × 5 @ 80 kg')).toBeTruthy()
    expect(within(rows[1]).getByText('A1')).toBeTruthy()
    expect(rows[0].getAttribute('data-verdict')).toBe('unanswered')
    expect(screen.getByText('0/2')).toBeTruthy()
    const finish = screen.getByRole('button', { name: 'Slutför passet' })
    expect(finish.className).toContain('border-line') // ghost until every row is answered
  })

  it('renders the hero image when the workout has a cover (slice 3b)', () => {
    session = { ...base(), workout_cover_url: 'https://x/hero.jpg' }
    renderPage()
    expect(screen.getByTestId('cover-hero').querySelector('img')?.getAttribute('src')).toBe('https://x/hero.jpg')
  })

  it('tapping a row shows the exercise detail + Klar/Justera/Hoppade över; Klar → PUT {outcome: done}', async () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /Knäböj/ }))
    expect(screen.getByTestId('exercise-detail')).toBeTruthy()
    expect(screen.getByText('Djupt, kontrollerat.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Video' }).getAttribute('href')).toBe('https://youtu.be/x')
    fireEvent.click(screen.getByRole('button', { name: 'Klar' }))
    await waitFor(() => expect(verdicts).toEqual([{ position: 0, verdict: { outcome: 'done' } }]))
  })

  it('Justera: per-set inputs prefilled from the prescription (16px, inputMode), edited values + note → PUT adjusted sets', async () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /Knäböj/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Justera' }))
    const form = screen.getByTestId('adjust-form')
    const reps1 = within(form).getByLabelText('Set 1 Reps') as HTMLInputElement
    const kg2 = within(form).getByLabelText('Set 2 kg') as HTMLInputElement
    expect(reps1.value).toBe('5')
    expect(kg2.value).toBe('80')
    expect(kg2.getAttribute('inputmode')).toBe('decimal')
    expect(reps1.getAttribute('inputmode')).toBe('numeric')
    fireEvent.change(kg2, { target: { value: '82,5' } })
    fireEvent.change(within(form).getByLabelText('Set 2 Reps'), { target: { value: '4' } })
    fireEvent.change(within(form).getByLabelText('Set 2 RPE'), { target: { value: '9' } })
    fireEvent.click(within(form).getAllByRole('button', { name: 'Ta bort' })[0]) // removes set 1 → set 2's values move up
    fireEvent.click(within(form).getByRole('button', { name: 'Lägg till set' }))
    fireEvent.change(within(form).getByPlaceholderText('T.ex. lättare vikt, färre set …'), { target: { value: 'Tungt idag' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Spara' }))
    await waitFor(() => expect(verdicts).toHaveLength(1))
    expect(verdicts[0]).toEqual({
      position: 0,
      verdict: {
        outcome: 'adjusted',
        adjustment_note: 'Tungt idag',
        sets: [
          { reps: 4, weight_kg: 82.5, time_s: null, distance_m: null, rpe: 9, rir: null },
          { reps: 4, weight_kg: 82.5, time_s: null, distance_m: null, rpe: 9, rir: null },
        ],
      },
    })
  })

  it('Hoppade över with a note → PUT skipped; the verdict shows on the row', async () => {
    session.logs = [{ id: 'l1', exercise_id: 'ex1', workout_exercise_id: 'we1', position: 0, set_number: 1, outcome: 'done', reps: 5, weight_kg: 80, time_s: null, distance_m: null, rpe: null, rir: null, adjustment_note: null, prescribed: null, logged_at: '' }]
    session.summary = { rows_total: 2, rows_logged: 1, done: 1, adjusted: 0, skipped: 0 }
    renderPage()
    const rows = screen.getAllByTestId('session-row')
    expect(rows[0].getAttribute('data-verdict')).toBe('done')
    expect(within(rows[0]).getByText('Klar')).toBeTruthy()
    fireEvent.click(within(rows[1]).getByRole('button', { name: /Utfall/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Hoppade över' }))
    fireEvent.change(within(screen.getByTestId('skip-form')).getByRole('textbox'), { target: { value: 'Ont i knät' } })
    fireEvent.click(within(screen.getByTestId('skip-form')).getByRole('button', { name: 'Hoppade över' }))
    await waitFor(() => expect(verdicts).toEqual([{ position: 1, verdict: { outcome: 'skipped', adjustment_note: 'Ont i knät' } }]))
  })

  it('all rows answered → primary "Slutför passet" → the sheet (RPE 1–10 + note) → POST complete {rpe_session, athlete_notes} → Idag', async () => {
    session.summary = { rows_total: 2, rows_logged: 2, done: 2, adjusted: 0, skipped: 0 }
    renderPage()
    const finish = screen.getByRole('button', { name: 'Slutför passet' })
    expect(finish.className).toContain('bg-accent')
    fireEvent.click(finish)
    const sheet = screen.getByTestId('complete-sheet')
    expect(within(sheet).queryByText(/inte svarat/)).toBeNull()
    fireEvent.click(within(sheet).getByRole('radio', { name: '8' }))
    fireEvent.change(within(sheet).getByPlaceholderText('Hur kändes det?'), { target: { value: 'Bra!' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Slutför' }))
    await waitFor(() => expect(completed).toEqual([{ rpe_session: 8, athlete_notes: 'Bra!' }]))
    await waitFor(() => expect(screen.getByText('today page')).toBeTruthy())
  })

  it('a completed session renders as the read-only record (one URL, both states) with the history link', () => {
    session.status = 'completed'
    session.completed_at = '2026-08-19T11:00:00Z'
    session.rpe_session = 7
    session.logs = [{ id: 'l1', exercise_id: 'ex1', workout_exercise_id: 'we1', position: 0, set_number: 1, outcome: 'adjusted', reps: 4, weight_kg: 82.5, time_s: null, distance_m: null, rpe: 9, rir: null, adjustment_note: 'Tungt', prescribed: null, logged_at: '' }]
    session.summary = { rows_total: 2, rows_logged: 1, done: 0, adjusted: 1, skipped: 0 }
    renderPage()
    expect(screen.getByTestId('session-record')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Historik' }).getAttribute('href')).toBe('/o/o1/train/history')
    expect(screen.queryByRole('button', { name: 'Slutför passet' })).toBeNull()
    expect(screen.getByText('1 av 2 klara · RPE 7')).toBeTruthy()
    const rows = screen.getAllByTestId('record-row')
    expect(rows[0].getAttribute('data-verdict')).toBe('adjusted')
    expect(within(rows[0]).getByText('4 × 82.5 kg · RPE 9')).toBeTruthy()
    expect(within(rows[0]).getByText('Tungt')).toBeTruthy()
    expect(within(rows[1]).getByText('Ej besvarad')).toBeTruthy()
  })
})
