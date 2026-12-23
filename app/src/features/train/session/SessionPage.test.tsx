import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../../../locales'
import type { CoachStep, Session, SetLog, SetLogInput, StepGuide } from '@/hooks/useSessions'

// A tiny store standing in for the query cache: the mocked hooks read it and the mocked writes
// change it, so the player moves on exactly as it does when the cache is updated.
let session: Session
let original: Session | null = null
/** A refresh of the session that failed (bad signal) while the player already shows it. */
let refreshFailed = false
const listeners = new Set<() => void>()
const setSession = (next: Session) => { session = next; listeners.forEach((l) => l()) }
const writes: Array<{ position: number; setNumber: number; input: SetLogInput | null }> = []
const verdicts: unknown[] = []
/** The player's adjustments (skip-rest / order / swap) and discards, as sent. */
const adjustments: unknown[] = []
const discarded: string[] = []
const completed: unknown[] = []
const uploads: unknown[] = []
const removals: string[] = []

type Adjust = { kind: 'skip-rest'; position: number; block?: boolean } | { kind: 'order'; order: number[] | null } | { kind: 'swap'; position: number; exerciseId: string | null }
/** The server's skip-rest and order, enough for the player to move on as it does with the real cache. */
function applyAdjust(p: Adjust) {
  adjustments.push(p)
  if (p.kind === 'skip-rest') {
    const target = session.snapshot.rows.find((r) => r.position === p.position)!
    const rows = session.snapshot.rows.filter((r) => r.position === p.position || (p.block && r.superset_group && r.superset_group === target.superset_group))
    const has = new Set(session.logs.map((l) => `${l.position}:${l.set_number}`))
    const added: SetLog[] = rows.flatMap((r) => (r.prescription.sets ?? []).map((_, i) => ({
      id: `k-${r.position}-${i + 1}`, exercise_id: r.exercise_id, workout_exercise_id: r.workout_exercise_id, position: r.position, set_number: i + 1, outcome: 'skipped' as const,
      reps: null, weight_kg: null, time_s: null, distance_m: null, rpe: null, rir: null, adjustment_note: null, prescribed: null, logged_at: '',
    })).filter((l) => !has.has(`${l.position}:${l.set_number}`)))
    setSession({ ...session, logs: [...session.logs, ...added] })
  }
  if (p.kind === 'order') {
    const order = p.order ?? session.snapshot.rows.map((r) => r.position)
    const steps = [...session.coach.steps].sort((a, b) => order.indexOf(a.position) - order.indexOf(b.position) || a.index - b.index).map((st, index) => ({ ...st, index }))
    setSession({ ...session, row_order: order, coach: { ...session.coach, steps } })
  }
}

function applyWrite(p: { position: number; setNumber: number; input: SetLogInput | null }) {
  writes.push(p)
  const others = session.logs.filter((l) => !(l.position === p.position && l.set_number === p.setNumber))
  const row = session.snapshot.rows.find((r) => r.position === p.position)!
  const log: SetLog | null = p.input === null ? null : {
    id: `l-${p.position}-${p.setNumber}`, exercise_id: row.exercise_id, workout_exercise_id: row.workout_exercise_id, position: p.position, set_number: p.setNumber,
    outcome: p.input.skipped ? 'skipped' : 'done', reps: p.input.reps ?? null, weight_kg: p.input.weight_kg ?? null, time_s: p.input.time_s ?? null, distance_m: p.input.distance_m ?? null,
    rpe: null, rir: null, adjustment_note: null, prescribed: null, logged_at: '',
  }
  setSession({ ...session, logs: log ? [...others, log] : others })
}

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Mitt utrymme' }, role: 'owner' }) }))
vi.mock('@/hooks/useFavorites', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useFavorites')>()
  return { ...mod, useMyFavorites: () => ({ data: [], isLoading: false, isError: false }), useToggleFavorite: () => ({ isPending: false, mutateAsync: async () => ({ favorite: true }) }) }
})
vi.mock('@/hooks/useSessions', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useSessions')>()
  return {
    ...mod,
    useSession: (_orgId: string | undefined, id: string | undefined) => {
      const current = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => session)
      // a correction's FinishSheet reads the original session (its published description)
      if (id === 'orig') return { data: original ?? undefined, isLoading: false, isError: false, isSuccess: !!original }
      return { data: current, isLoading: false, isError: refreshFailed, isSuccess: !refreshFailed }
    },
    useLogSet: () => ({ isPending: false, mutate: applyWrite }),
    useBlockResult: () => ({ isPending: false, mutate: vi.fn() }),
    useRecordVerdict: () => ({ isPending: false, mutateAsync: async (p: unknown) => { verdicts.push(p); return session } }),
    useCompleteSession: () => ({ isPending: false, mutateAsync: async (p: unknown) => { completed.push(p); return session } }),
    useAbandonSession: () => ({ isPending: false, mutateAsync: async () => session }),
    useAdjustSession: () => ({ isPending: false, mutate: applyAdjust }),
    useDiscardSession: () => ({ isPending: false, mutateAsync: async (id: string) => { discarded.push(id); return { id, deleted: true } } }),
    useAddSessionMedia: () => ({ isPending: false, mutateAsync: async (p: { kind: string; exerciseId?: string | null }) => { uploads.push(p); return null } }),
    useRemoveSessionMedia: () => ({ isPending: false, mutateAsync: async (id: string) => { removals.push(id) } }),
  }
})
vi.mock('@/lib/video-convert', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/video-convert')>()
  return { ...mod, prepareVideo: async (file: File) => ({ video: file, poster: null, converted: false }) }
})
vi.mock('@/hooks/useExercises', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useExercises')>()
  return {
    ...mod,
    useExercise: () => ({ data: { id: 'ex1', description: 'Djupt, kontrollerat.', video_url: 'https://youtu.be/x', media: { image: null, video: null } }, isLoading: false }),
    useExerciseMediaUrls: () => ({ data: undefined }),
  }
})

// the exercise list behind "Byt övning" — two exercises to pick from
vi.mock('@/features/build/workouts/ExercisePicker', () => ({
  ExercisePicker: ({ onPick }: { onPick: (ex: { id: string; name: string }) => void }) => (
    <div data-testid="exercise-picker">
      {[{ id: 'ex9', name: 'Benpress' }, { id: 'ex8', name: 'Utfall' }].map((ex) => <button key={ex.id} type="button" onClick={() => onPick(ex)}>{ex.name}</button>)}
    </div>
  ),
}))

import { SessionPage } from './SessionPage'
import { tapGuard } from './coach/tapGuard'
import { UNDO_MS } from './media/SessionMediaPicker'

const kg = (reps: number, value: number) => ({ reps, load: { kind: 'kg' as const, value } })
const hold = { time_s: 45, load: { kind: 'bodyweight' as const } }
const step = (index: number, position: number, set_number: number, set_count: number, name: string, set: CoachStep['set'], work_s: number | null, rest_after_s: number | null): CoachStep =>
  ({ index, position, set_number, set_count, group: null, round: null, exercise: { id: `ex${position + 1}`, name }, set, work_s, rest_after_s, guide: null })

/** Knäböj 2 × 5 @ 80 kg (rest 120) then Planka 2 × 45 s (rest 30) — as the server would script it. */
const base = (): Session => ({
  id: 's1', org_id: 'o1', athlete_user_id: 'u1', assignment_id: 'a1', program_day_id: 'd1', plan_item_id: 'd1', workout_id: 'w1', status: 'in_progress', started_at: new Date().toISOString(), completed_at: null,
  athlete_notes: null, rpe_session: null, corrects_session_id: null, is_test: false,
  workout: { id: 'w1', name: 'Pass A', slug: 'pass-a', description: null, est_duration_min: 45 },
  day: { id: 'd1', label: 'Dag 1 — Ben', notes: 'Lugnt tempo.', sequence_index: 1, week_number: null, weekday: null, is_optional: false, plan_item_id: null, plan_position: null },
  program: { id: 'p1', name: 'Grund', schedule_mode: 'sequence' },
  summary: { rows_total: 2, rows_logged: 0, done: 0, adjusted: 0, skipped: 0 }, athlete: { user_id: 'u1', display_name: 'Alva' }, created_at: '', updated_at: '',
  snapshot: {
    workout: { id: 'w1', name: 'Pass A', slug: 'pass-a', description: null, est_duration_min: 45 },
    rows: [
      { position: 0, workout_exercise_id: 'we1', exercise_id: 'ex1', exercise: { id: 'ex1', name: 'Knäböj', load_type: 'weight', movement_pattern: 'squat' }, superset_group: null, prescription: { sets: [kg(5, 80), kg(5, 80)], rest_s: 120, notes: 'Knäna ut.' } },
      { position: 1, workout_exercise_id: 'we2', exercise_id: 'ex2', exercise: { id: 'ex2', name: 'Planka', load_type: 'time', movement_pattern: 'core' }, superset_group: null, prescription: { sets: [hold, hold], rest_s: 30 } },
    ],
    day: { id: 'd1', label: 'Dag 1 — Ben', notes: 'Lugnt tempo.', sequence_index: 1, week_number: null, weekday: null, is_optional: false, plan_item_id: null, plan_position: null },
    program: { id: 'p1', name: 'Grund', schedule_mode: 'sequence' },
    abilities: null,
  },
  logs: [],
  progress: [{ position: 0, sets_planned: 2, sets_logged: 0, outcome: null }, { position: 1, sets_planned: 2, sets_logged: 0, outcome: null }],
  coach: {
    steps: [
      step(0, 0, 1, 2, 'Knäböj', kg(5, 80), null, 120), step(1, 0, 2, 2, 'Knäböj', kg(5, 80), null, 120),
      step(2, 1, 1, 2, 'Planka', hold, 45, 30), step(3, 1, 2, 2, 'Planka', hold, 45, null),
    ],
    totals: { steps: 4, timed_steps: 2, work_s: 90, rest_s: 270, estimated_s: 440 },
    warnings: [],
  },
  previous: {},
  workout_cover_url: null,
  post: null,
  media: [],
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
const klar = () => within(screen.getByTestId('set-editor')).getByRole('button', { name: 'Klar' })

describe('SessionPage — the player', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    localStorage.clear()
    session = base(); original = null; refreshFailed = false; writes.length = 0; verdicts.length = 0; completed.length = 0; uploads.length = 0; removals.length = 0
    adjustments.length = 0; discarded.length = 0
    tapGuard.ms = 0 // tests tap through a workout at once; the double-tap test turns the guard on
  })
  afterEach(() => { vi.useRealTimers() })

  it('opens on the first set of the script: title, progress, the day note, one card per exercise, the set in hand with its values on steppers', () => {
    renderPage()
    expect(screen.getByRole('heading', { name: 'Dag 1 — Ben' })).toBeTruthy()
    expect(screen.getByText(/0 av 4 set/)).toBeTruthy()
    expect(screen.getByText('Lugnt tempo.')).toBeTruthy()
    const cards = screen.getAllByTestId('exercise-card')
    expect(cards).toHaveLength(2)
    expect(cards[0].getAttribute('data-open')).toBe('true')
    expect(cards[1].getAttribute('data-open')).toBe('false')
    expect(within(cards[0]).getByText('Knäna ut.')).toBeTruthy()
    const editor = screen.getByTestId('set-editor')
    expect(within(editor).getByText('Set 1 av 2')).toBeTruthy()
    const reps = within(editor).getByRole('textbox', { name: 'Reps' }) as HTMLInputElement
    const weight = within(editor).getByRole('textbox', { name: 'Vikt (kg)' }) as HTMLInputElement
    expect([reps.value, weight.value]).toEqual(['5', '80'])
    expect([reps.getAttribute('inputmode'), weight.getAttribute('inputmode')]).toEqual(['numeric', 'decimal'])
    expect(within(editor).getByText('Sedan vila 2:00')).toBeTruthy()
    expect(screen.queryByTestId('coach-dock')).toBeNull()
  })

  it('a refresh that fails mid-session (bad signal in the gym) keeps the player — the session is still there', () => {
    refreshFailed = true
    renderPage()
    expect(screen.getByRole('heading', { name: 'Dag 1 — Ben' })).toBeTruthy()
    expect(screen.getByTestId('set-editor')).toBeTruthy()
  })

  it('Klar ticks the set as it stands, moves to the next one and starts the rest the script gives: a dock with the time and what comes next; +15 s and skip', () => {
    renderPage()
    fireEvent.click(klar())
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { reps: 5, weight_kg: 80 } }])
    expect(within(screen.getByTestId('set-editor')).getByText('Set 2 av 2')).toBeTruthy()
    const dock = screen.getByTestId('coach-dock')
    expect(dock.getAttribute('data-mode')).toBe('rest')
    expect(within(dock).getByRole('timer').textContent).toBe('2:00')
    expect(within(dock).getByText('Sedan: Set 2 · 5 × 80 kg')).toBeTruthy()
    fireEvent.click(within(dock).getByRole('button', { name: '+15 s' }))
    expect(within(dock).getByRole('timer').textContent).toBe('2:15')
    fireEvent.click(within(dock).getByRole('button', { name: 'Hoppa över vilan' }))
    expect(screen.queryByTestId('coach-dock')).toBeNull()
  })

  it('plus and minus change the values: −1 rep and +2,5 kg are logged, and the next set of the same ask starts from them', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Minska Reps' }))
    fireEvent.click(screen.getByRole('button', { name: 'Öka Vikt (kg)' }))
    expect((screen.getByRole('textbox', { name: 'Vikt (kg)' }) as HTMLInputElement).value).toBe('82,5')
    fireEvent.click(klar())
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { reps: 4, weight_kg: 82.5 } }])
    expect((screen.getByRole('textbox', { name: 'Vikt (kg)' }) as HTMLInputElement).value).toBe('82,5')
    // a typed value (comma or dot) is taken as it is
    fireEvent.change(screen.getByRole('textbox', { name: 'Vikt (kg)' }), { target: { value: '77,5' } })
    fireEvent.click(klar())
    expect(writes[1]).toEqual({ position: 0, setNumber: 2, input: { reps: 4, weight_kg: 77.5 } })
  })

  it('a ticked set can be taken in hand again: Spara rewrites it, Ångra un-ticks it; Hoppa över skips a set; an extra set can be added', () => {
    renderPage()
    fireEvent.click(klar())
    fireEvent.click(screen.getAllByTestId('set-row')[0]) // set 1, ticked
    const editor = screen.getByTestId('set-editor')
    expect(within(editor).getByText('Set 1 av 2')).toBeTruthy()
    fireEvent.click(within(editor).getByRole('button', { name: 'Minska Reps' }))
    fireEvent.click(within(editor).getByRole('button', { name: 'Spara' }))
    expect(writes[1]).toEqual({ position: 0, setNumber: 1, input: { reps: 4, weight_kg: 80 } })
    fireEvent.click(screen.getAllByTestId('set-row')[0])
    fireEvent.click(within(screen.getByTestId('set-editor')).getByRole('button', { name: 'Ångra' }))
    expect(writes[2]).toEqual({ position: 0, setNumber: 1, input: null })
    fireEvent.click(within(screen.getByTestId('set-editor')).getByRole('button', { name: 'Hoppa över' }))
    expect(writes[3]).toEqual({ position: 0, setNumber: 1, input: { skipped: true } })
    fireEvent.click(within(screen.getAllByTestId('exercise-card')[0]).getByRole('button', { name: 'Lägg till set' }))
    expect(within(screen.getByTestId('set-editor')).getByText('Extra set 3')).toBeTruthy()
    fireEvent.click(klar())
    expect(writes[4]).toMatchObject({ position: 0, setNumber: 3, input: { reps: 5, weight_kg: 80 } })
  })

  it('Hoppa över övningen skips a whole exercise that has nothing ticked; Teknik opens the exercise in a sheet', async () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Teknik' }))
    expect(within(screen.getByRole('dialog')).getByText('Djupt, kontrollerat.')).toBeTruthy()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Stäng' }))
    fireEvent.click(screen.getByRole('button', { name: 'Hoppa över övningen' }))
    await waitFor(() => expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: false }]))
    // the next exercise is in hand, and "Ångra" is offered instead of a question
    expect(screen.getAllByTestId('exercise-card')[1].getAttribute('data-open')).toBe('true')
    expect(within(screen.getByTestId('player-toast')).getByText('Resten av Knäböj hoppades över')).toBeTruthy()
  })

  it('a timed set runs on the clock: Starta opens the full-screen clock, the clock ticks the set off when it runs out, rests, and starts the next bout by itself', () => {
    session = { ...base(), logs: [
      { id: 'a', exercise_id: 'ex1', workout_exercise_id: 'we1', position: 0, set_number: 1, outcome: 'done', reps: 5, weight_kg: 80, time_s: null, distance_m: null, rpe: null, rir: null, adjustment_note: null, prescribed: null, logged_at: '' },
      { id: 'b', exercise_id: 'ex1', workout_exercise_id: 'we1', position: 0, set_number: 2, outcome: 'done', reps: 5, weight_kg: 80, time_s: null, distance_m: null, rpe: null, rir: null, adjustment_note: null, prescribed: null, logged_at: '' },
    ] }
    vi.useFakeTimers()
    renderPage()
    expect(screen.getAllByTestId('exercise-card')[1].getAttribute('data-open')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Starta 0:45' }))
    const clock = () => screen.getByTestId('coach-screen')
    expect(clock().getAttribute('data-mode')).toBe('work')
    expect(within(clock()).getByRole('timer').textContent).toBe('0:45')
    expect(within(clock()).getByText('Planka')).toBeTruthy()
    expect(within(clock()).getByText('Sedan: vila 0:30')).toBeTruthy()
    act(() => { vi.advanceTimersByTime(20_000) })
    expect(within(clock()).getByRole('timer').textContent).toBe('0:25')
    act(() => { vi.advanceTimersByTime(26_000) })
    // the bout is over: ticked with its 45 s, and the rest runs
    expect(writes).toEqual([{ position: 1, setNumber: 1, input: { time_s: 45 } }])
    expect(clock().getAttribute('data-mode')).toBe('rest')
    expect(within(clock()).getByText('Set 2 av 2 · 45 s · Kroppsvikt')).toBeTruthy()
    act(() => { vi.advanceTimersByTime(31_000) })
    // the rest is over: the next bout of the same exercise started by itself
    expect(clock().getAttribute('data-mode')).toBe('work')
    // ended early: ticked with the seconds actually held, and — the last set — the finish sheet opens
    act(() => { vi.advanceTimersByTime(10_000) })
    fireEvent.click(within(clock()).getByRole('button', { name: 'Klar' }))
    expect(writes[1]).toEqual({ position: 1, setNumber: 2, input: { time_s: 10 } })
    expect(screen.queryByTestId('coach-screen')).toBeNull()
    expect(screen.getByTestId('complete-sheet')).toBeTruthy()
  })

  // ── abilities (spec 2026-11-23 §4.8): the page shows the person's own numbers, it never asks for them ──

  const guide = (over: Partial<StepGuide>): StepGuide => ({ zone: null, level: null, kg: null, watts: null, bpm: null, pace_s_per_km: null, rpe: null, from: {}, ...over })
  const pct = { reps: 5, load: { kind: 'percent_rm' as const, value: 80 } }
  const zone = (time_s: number, value: number) => ({ time_s, load: { kind: 'zone' as const, value } })
  const easy = guide({ zone: 2, level: 'easy', watts: { min: 140, max: 188 }, bpm: { min: 114, max: 133 }, pace_s_per_km: { min: 284, max: 321 }, rpe: { min: 3, max: 4 } })
  const hard = guide({ zone: 4, level: 'hard', watts: { min: 228, max: 263 }, bpm: { min: 152, max: 171 }, pace_s_per_km: { min: 245, max: 263 }, rpe: { min: 7, max: 8 } })
  /** Knäböj 2 × 5 @ 80 % of 1RM (rest 150), then Löpning 5 min easy + 30 s hard with no rest between — `guides` = what the server resolved for this person. */
  const relative = (guides: { kg: StepGuide | null; easy: StepGuide | null; hard: StepGuide | null }): Session => {
    const b = base()
    return {
      ...b,
      snapshot: {
        ...b.snapshot,
        rows: [
          { position: 0, workout_exercise_id: 'we1', exercise_id: 'ex1', exercise: { id: 'ex1', name: 'Knäböj', load_type: 'weight', movement_pattern: 'squat' }, superset_group: null, prescription: { sets: [pct, pct], rest_s: 150 } },
          { position: 1, workout_exercise_id: 'we2', exercise_id: 'ex2', exercise: { id: 'ex2', name: 'Löpning', load_type: 'time', movement_pattern: 'locomotion' }, superset_group: null, prescription: { sets: [zone(300, 2), zone(30, 4)], rest_s: 0 } },
        ],
        abilities: {},
      },
      coach: {
        steps: [
          { ...step(0, 0, 1, 2, 'Knäböj', pct, null, 150), guide: guides.kg }, { ...step(1, 0, 2, 2, 'Knäböj', pct, null, 150), guide: guides.kg },
          { ...step(2, 1, 1, 2, 'Löpning', zone(300, 2), 300, 0), guide: guides.easy }, { ...step(3, 1, 2, 2, 'Löpning', zone(30, 4), 30, null), guide: guides.hard },
        ],
        totals: { steps: 4, timed_steps: 2, work_s: 330, rest_s: 300, estimated_s: 710 },
        warnings: [],
      },
    }
  }
  const squatDone = (): SetLog[] => [1, 2].map((n) => ({ id: `d${n}`, exercise_id: 'ex1', workout_exercise_id: 'we1', position: 0, set_number: n, outcome: 'done' as const, reps: 5, weight_kg: 95, time_s: null, distance_m: null, rpe: null, rir: null, adjustment_note: null, prescribed: null, logged_at: '' }))

  it('a share of a max shows the relative ask and the person\'s kilos, and the kilo stepper starts from them; "Förra gången" is one quiet line', () => {
    session = { ...relative({ kg: guide({ kg: 95, from: { one_rm_kg: { value: 120, source: 'entered' } } }), easy, hard }), previous: { ex1: { session_id: 's0', date: '2026-11-12T10:00:00Z', sets: Array.from({ length: 4 }, () => ({ reps: 6, weight_kg: 80, time_s: null, distance_m: null })) } } }
    renderPage()
    const editor = screen.getByTestId('set-editor')
    expect(within(editor).getByText('5 × 80 % av 1RM')).toBeTruthy()
    const shown = within(editor).getByTestId('set-guide')
    expect(within(shown).getByText('95 kg')).toBeTruthy()
    expect(within(shown).getByText('Ditt max 120 kg')).toBeTruthy()
    expect((within(editor).getByRole('textbox', { name: 'Vikt (kg)' }) as HTMLInputElement).value).toBe('95')
    expect(screen.getByTestId('previous-line').textContent).toBe('Förra gången, 12 nov: 6 × 80 kg · 4 set')
    // the set to come carries its kilos too
    expect(screen.getAllByTestId('set-row')[0].textContent).toBe('25 × 80 % av 1RM · 95 kg')
    // Klar logs the kilos that were shown — nobody typed them
    fireEvent.click(klar())
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { reps: 5, weight_kg: 95 } }])
  })

  it('a zone set shows its level word with the person\'s targets as chips; the clock says the level instead of "Kör", with the targets under it, and hands over to the next zone by itself', () => {
    session = { ...relative({ kg: null, easy, hard }), logs: squatDone() }
    vi.useFakeTimers()
    renderPage()
    const editor = screen.getByTestId('set-editor')
    const shown = within(editor).getByTestId('set-guide')
    expect(shown.textContent).toBe('Lätt140–188 W114–133 slag/min4:44–5:21 /km')
    expect(within(shown).getByTestId('zone-bars').getAttribute('data-zone')).toBe('2')
    // the header says how long; the level is not repeated there
    expect(within(editor).getByText('5 min')).toBeTruthy()
    expect(within(editor).queryByText('5 min · Lätt')).toBeNull()
    expect(screen.getAllByTestId('set-row')[0].textContent).toBe('230 s · Hårt')
    fireEvent.click(screen.getByRole('button', { name: 'Starta 5:00' }))
    const clock = () => screen.getByTestId('coach-screen')
    expect(within(clock()).getByTestId('clock-phase').textContent).toBe('Lätt')
    expect(within(clock()).getByTestId('clock-targets').textContent).toBe('140–188 W114–133 slag/min4:44–5:21 /km')
    expect(within(clock()).getByText('Set 1 av 2 · 5 min')).toBeTruthy()
    expect(within(clock()).getByText('Sedan: 30 s · Hårt')).toBeTruthy()
    expect(within(clock()).queryByText('Kör')).toBeNull()
    // five minutes later the hard bout runs — no tap, no rest between them
    act(() => { vi.advanceTimersByTime(301_000) })
    expect(writes).toEqual([{ position: 1, setNumber: 1, input: { time_s: 300 } }])
    expect(clock().getAttribute('data-mode')).toBe('work')
    expect(within(clock()).getByTestId('clock-phase').textContent).toBe('Hårt')
    expect(within(clock()).getByTestId('zone-bars').getAttribute('data-zone')).toBe('4')
    expect(within(clock()).getByTestId('clock-targets').textContent).toBe('228–263 W152–171 slag/min4:05–4:23 /km')
    // small, it says the level too
    fireEvent.click(within(clock()).getByRole('button', { name: 'Visa passet' }))
    expect(within(screen.getByTestId('coach-dock')).getByText('Hårt')).toBeTruthy()
  })

  it('"Sedan" names the next bout of the same exercise also when it is another row (warm-up → intervals); a paused clock still says the level', () => {
    const b = base()
    const run = { id: 'run', name: 'Löpning', load_type: 'time', movement_pattern: 'locomotion' }
    const bout = (index: number, position: number, set_number: number, set_count: number, set: CoachStep['set'], rest: number | null, g: StepGuide): CoachStep =>
      ({ ...step(index, position, set_number, set_count, 'Löpning', set, set.time_s ?? null, rest), exercise: { id: 'run', name: 'Löpning' }, guide: g })
    const bare = (g: StepGuide) => guide({ zone: g.zone, level: g.level, rpe: g.rpe })
    session = {
      ...b,
      snapshot: {
        ...b.snapshot,
        rows: [
          { position: 0, workout_exercise_id: 'we1', exercise_id: 'run', exercise: run, superset_group: null, prescription: { sets: [zone(600, 2)], rest_s: 0 } },
          { position: 1, workout_exercise_id: 'we2', exercise_id: 'run', exercise: run, superset_group: null, prescription: { sets: [zone(300, 2), zone(30, 4)], rest_s: 0 } },
        ],
        abilities: {},
      },
      progress: [{ position: 0, sets_planned: 1, sets_logged: 0, outcome: null }, { position: 1, sets_planned: 2, sets_logged: 0, outcome: null }],
      coach: { steps: [bout(0, 0, 1, 1, zone(600, 2), 0, bare(easy)), bout(1, 1, 1, 2, zone(300, 2), 0, bare(easy)), bout(2, 1, 2, 2, zone(30, 4), null, bare(hard))], totals: { steps: 3, timed_steps: 3, work_s: 930, rest_s: 0, estimated_s: 930 }, warnings: [] },
    }
    vi.useFakeTimers()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Starta 10:00' }))
    const clock = () => within(screen.getByTestId('coach-screen'))
    // the warm-up hands over to the first interval: the same exercise, another row — the bout, not "Löpning" again
    expect(clock().getByText('Sedan: 5 min · Lätt')).toBeTruthy()
    expect(clock().queryByText('Sedan: Löpning')).toBeNull()
    expect(clock().getByText('Set 1 av 1 · 10 min')).toBeTruthy()
    // paused: the phase word is "Pausad", so the bout line carries the level
    fireEvent.click(clock().getByRole('button', { name: 'Pausa' }))
    expect(clock().getByTestId('clock-phase').textContent).toBe('Pausad')
    expect(clock().getByText('Set 1 av 1 · 10 min · Lätt')).toBeTruthy()
    fireEvent.click(clock().getByRole('button', { name: 'Fortsätt' }))
    expect(clock().getByTestId('clock-phase').textContent).toBe('Lätt')
    expect(clock().getByText('Set 1 av 1 · 10 min')).toBeTruthy()
    // inside the interval row it is the next bout too; a different exercise is still named
    act(() => { vi.advanceTimersByTime(601_000) })
    expect(clock().getByText('Sedan: 30 s · Hårt')).toBeTruthy()
  })

  it('a different exercise after the clock is named, not described', () => {
    session = { ...session, logs: [1, 2].map((n) => ({ id: `d${n}`, exercise_id: 'ex1', workout_exercise_id: 'we1', position: 0, set_number: n, outcome: 'done' as const, reps: 5, weight_kg: 80, time_s: null, distance_m: null, rpe: null, rir: null, adjustment_note: null, prescribed: null, logged_at: '' })) }
    const b = session
    // Planka 45 s with no rest, then another exercise
    session = { ...b, coach: { ...b.coach, steps: [b.coach.steps[0], b.coach.steps[1], { ...b.coach.steps[2], rest_after_s: 0 }, { ...b.coach.steps[3], position: 2, set_number: 1, set_count: 1, exercise: { id: 'ex3', name: 'Sidoplanka' } }] } }
    vi.useFakeTimers()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Starta 0:45' }))
    expect(within(screen.getByTestId('coach-screen')).getByText('Sedan: Sidoplanka')).toBeTruthy()
  })

  it('without abilities nothing is missing: the relative ask stands alone, the kilos are a faint dash, a zone says the effort it stands for', () => {
    // no max for the squat → no guide; a zone still has its level and its effort range
    const bare = (g: StepGuide) => guide({ zone: g.zone, level: g.level, rpe: g.rpe })
    session = relative({ kg: null, easy: bare(easy), hard: bare(hard) })
    renderPage()
    const editor = screen.getByTestId('set-editor')
    expect(within(editor).getByText('5 × 80 % av 1RM')).toBeTruthy()
    expect(within(editor).queryByTestId('set-guide')).toBeNull()
    const kilos = within(editor).getByRole('textbox', { name: 'Vikt (kg)' }) as HTMLInputElement
    expect([kilos.value, kilos.placeholder]).toEqual(['', '–'])
    expect(screen.queryByTestId('previous-line')).toBeNull()
    expect(screen.getAllByTestId('set-row')[0].textContent).toBe('25 × 80 % av 1RM')
    // Klar still ticks the set: no kilos are made up
    fireEvent.click(klar())
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { reps: 5, weight_kg: null } }])
    session = { ...session, logs: squatDone() }
    act(() => setSession(session))
    expect(screen.getByTestId('set-guide').textContent).toBe('LättAnsträngning 3–4 av 10')
  })

  it('a session from before abilities existed (no guides, no `previous`) plays as it always did', () => {
    const old = base()
    session = { ...old, previous: undefined as never, snapshot: { ...old.snapshot, abilities: null } }
    renderPage()
    expect(screen.queryByTestId('set-guide')).toBeNull()
    expect(screen.queryByTestId('previous-line')).toBeNull()
    expect((screen.getByRole('textbox', { name: 'Vikt (kg)' }) as HTMLInputElement).value).toBe('80')
  })

  it('the finish sheet: what the session came to, RPE in one tap, a note → complete → Idag', async () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Avsluta passet' }))
    const sheet = screen.getByTestId('complete-sheet')
    expect(within(sheet).getByText('Du har inte svarat på alla övningar än. Du kan slutföra ändå.')).toBeTruthy()
    // the sheet's title row names it once — no second "Avsluta passet" heading under it
    expect(within(screen.getByRole('dialog')).getAllByText('Avsluta passet', { selector: 'p, span' })).toHaveLength(1)
    fireEvent.click(within(sheet).getByRole('radio', { name: '8' }))
    fireEvent.change(within(sheet).getByPlaceholderText('Hur kändes det?'), { target: { value: 'Bra!' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Spara och avsluta' }))
    await waitFor(() => expect(completed).toEqual([{ rpe_session: 8, athlete_notes: 'Bra!', description: null }]))
    await waitFor(() => expect(screen.getByText('today page')).toBeTruthy())
  })

  it('the finish sheet (social): a description for the feed, the secret note says only you see it, and photos/videos upload at once', async () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Avsluta passet' }))
    const sheet = screen.getByTestId('complete-sheet')
    expect(within(sheet).getByText('Beskrivning')).toBeTruthy()
    expect(within(sheet).getByText('Syns i flödet för dem som följer dig.')).toBeTruthy()
    expect(within(sheet).getByText('Hemlig anteckning')).toBeTruthy()
    expect(within(sheet).getByText('Bara du ser den – den visas aldrig i flödet.')).toBeTruthy()
    for (const name of ['Lägg till', 'Ta bild', 'Filma']) expect(within(sheet).getByRole('button', { name })).toBeTruthy()
    // the camera inputs ask for the camera, the library input takes several files
    expect(within(sheet).getByTestId('media-input-photo').getAttribute('capture')).toBe('environment')
    expect(within(sheet).getByTestId('media-input-video').getAttribute('accept')).toBe('video/*')
    expect(within(sheet).getByTestId('media-input-library').hasAttribute('multiple')).toBe(true)
    const photo = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'bild.jpg', { type: 'image/jpeg' })
    fireEvent.change(within(sheet).getByTestId('media-input-library'), { target: { files: [photo] } })
    await waitFor(() => expect(uploads).toHaveLength(1))
    expect(uploads[0]).toMatchObject({ kind: 'image', exerciseId: null })
    fireEvent.change(within(sheet).getByTestId('finish-description'), { target: { value: '  Tungt men bra  ' } })
    await waitFor(() => expect((within(sheet).getByRole('button', { name: 'Spara och avsluta' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Spara och avsluta' }))
    await waitFor(() => expect(completed).toEqual([{ rpe_session: null, athlete_notes: null, description: 'Tungt men bra' }]))
  })

  it('a correction shows the description already published, and sends what the field holds', async () => {
    original = { ...base(), id: 'orig', status: 'completed', completed_at: new Date().toISOString(), post: { description: 'Tungt idag', created_at: '', updated_at: '' } }
    setSession({ ...base(), corrects_session_id: 'orig' })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Avsluta passet' }))
    const sheet = screen.getByTestId('complete-sheet')
    const field = within(sheet).getByTestId('finish-description') as HTMLTextAreaElement
    expect(field.value).toBe('Tungt idag')
    // clearing it clears the published text
    fireEvent.change(field, { target: { value: '' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Spara och avsluta' }))
    await waitFor(() => expect(completed).toEqual([{ rpe_session: null, athlete_notes: null, description: null }]))
  })

  it('a correction left untouched sends the published description as it stands', async () => {
    original = { ...base(), id: 'orig', status: 'completed', completed_at: new Date().toISOString(), post: { description: 'Tungt idag', created_at: '', updated_at: '' } }
    setSession({ ...base(), corrects_session_id: 'orig' })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Avsluta passet' }))
    const sheet = screen.getByTestId('complete-sheet')
    fireEvent.click(within(sheet).getByRole('button', { name: 'Spara och avsluta' }))
    await waitFor(() => expect(completed).toEqual([{ rpe_session: null, athlete_notes: null, description: 'Tungt idag' }]))
  })

  it('the exercise sheet takes a photo/video for that exercise', async () => {
    setSession({ ...base(), media: [{ id: 'm1', post_id: 's1', exercise_id: 'ex1', kind: 'image', mime: 'image/jpeg', size_bytes: 10, position: 0, url: 'https://x/a.jpg', poster_url: null, created_at: '' }, { id: 'm2', post_id: 's1', exercise_id: null, kind: 'image', mime: 'image/jpeg', size_bytes: 10, position: 1, url: 'https://x/b.jpg', poster_url: null, created_at: '' }] })
    renderPage()
    fireEvent.click(within(screen.getAllByTestId('exercise-card')[0]).getByRole('button', { name: 'Teknik' }))
    const box = screen.getByTestId('exercise-media')
    expect(within(box).getByText('Lägg till bild/film')).toBeTruthy()
    expect(within(box).getAllByTestId('media-thumb')).toHaveLength(1) // only this exercise's
    const clip = new File([new Uint8Array([0, 0, 0, 0x18])], 'klipp.mov', { type: 'video/quicktime' })
    fireEvent.change(within(box).getByTestId('media-input-video'), { target: { files: [clip] } })
    await waitFor(() => expect(uploads).toHaveLength(1))
    expect(uploads[0]).toMatchObject({ kind: 'video', exerciseId: 'ex1' })
  })

  it('removing an image waits behind "Ångra": undo brings it back, otherwise it is deleted after a few seconds', () => {
    setSession({ ...base(), media: [{ id: 'm1', post_id: 's1', exercise_id: 'ex1', kind: 'image', mime: 'image/jpeg', size_bytes: 10, position: 0, url: 'https://x/a.jpg', poster_url: null, created_at: '' }] })
    renderPage()
    fireEvent.click(within(screen.getAllByTestId('exercise-card')[0]).getByRole('button', { name: 'Teknik' }))
    const box = screen.getByTestId('exercise-media')
    vi.useFakeTimers()
    try {
      fireEvent.click(within(box).getByRole('button', { name: 'Ta bort bilden' }))
      expect(within(box).queryAllByTestId('media-thumb')).toHaveLength(0)
      expect(within(box).getByTestId('media-undo').textContent).toContain('Bilden togs bort.')
      fireEvent.click(within(box).getByRole('button', { name: 'Ångra' }))
      expect(within(box).getAllByTestId('media-thumb')).toHaveLength(1)
      act(() => { vi.advanceTimersByTime(UNDO_MS) })
      expect(removals).toEqual([])

      fireEvent.click(within(box).getByRole('button', { name: 'Ta bort bilden' }))
      act(() => { vi.advanceTimersByTime(UNDO_MS - 1) })
      expect(removals).toEqual([])
      act(() => { vi.advanceTimersByTime(1) })
      expect(removals).toEqual(['m1'])
      expect(within(box).queryByTestId('media-undo')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('throwing the session away says the images and videos go too — only when there are any', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Avsluta passet' }))
    fireEvent.click(within(screen.getByTestId('complete-sheet')).getByRole('button', { name: 'Släng passet' }))
    expect(screen.queryByTestId('abandon-media-note')).toBeNull()
    cleanup()
    setSession({ ...base(), media: [{ id: 'm1', post_id: 's1', exercise_id: null, kind: 'image', mime: 'image/jpeg', size_bytes: 10, position: 0, url: 'https://x/a.jpg', poster_url: null, created_at: '' }] })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Avsluta passet' }))
    fireEvent.click(within(screen.getByTestId('complete-sheet')).getByRole('button', { name: 'Släng passet' }))
    expect(screen.getByTestId('abandon-media-note').textContent).toBe('Bilderna och filmerna du lagt till tas bort.')
  })

  it('renders the picture when the workout has a cover', () => {
    session.workout_cover_url = 'https://signed.example/w1.jpg'
    renderPage()
    expect(screen.getByTestId('cover-hero').querySelector('img')?.getAttribute('src')).toBe('https://signed.example/w1.jpg')
  })

  it('a completed session renders as the read-only record (one URL, both states) with the history link; a row\'s outcome comes from the server', () => {
    session.status = 'completed'
    session.completed_at = '2026-08-19T11:00:00Z'
    session.rpe_session = 7
    session.logs = [{ id: 'l1', exercise_id: 'ex1', workout_exercise_id: 'we1', position: 0, set_number: 1, outcome: 'adjusted', reps: 4, weight_kg: 82.5, time_s: null, distance_m: null, rpe: 9, rir: null, adjustment_note: 'Tungt', prescribed: null, logged_at: '' }]
    session.summary = { rows_total: 2, rows_logged: 1, done: 0, adjusted: 1, skipped: 0 }
    session.progress = [{ position: 0, sets_planned: 2, sets_logged: 1, outcome: 'adjusted' }, { position: 1, sets_planned: 2, sets_logged: 0, outcome: null }]
    renderPage()
    expect(screen.getByTestId('session-record')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Historik' }).getAttribute('href')).toBe('/o/o1/train/history')
    expect(screen.queryByTestId('player')).toBeNull()
    expect(screen.getByText('1 av 2 klara · RPE 7')).toBeTruthy()
    const rows = screen.getAllByTestId('record-row')
    expect(rows[0].getAttribute('data-verdict')).toBe('adjusted')
    expect(within(rows[0]).getByText('4 × 82.5 kg · RPE 9')).toBeTruthy()
    expect(within(rows[0]).getByText('Tungt')).toBeTruthy()
    expect(within(rows[1]).getByText('Ej besvarad')).toBeTruthy()
  })
})

// ── the owner's list §10: you never get stuck in a session (docs/SESSION-PLAYER-STATES.md) ──

const free = { kind: 'free' as const }
const timed = (time_s: number) => ({ time_s, load: free })
type RowSpec = { name: string; sets: CoachStep['set'][]; rest_s: number; group?: string }
/** A session from rows, with the coach script the server would give it (straight rows in order). */
function sessionOf(specs: RowSpec[]): Session {
  const b = base()
  const rows = specs.map((r, position) => ({
    position, workout_exercise_id: `we${position + 1}`, exercise_id: `ex${position + 1}`,
    exercise: { id: `ex${position + 1}`, name: r.name, load_type: r.sets.every((x) => x.time_s) ? 'time' : 'weight', movement_pattern: 'other' },
    superset_group: r.group ?? null, prescription: { sets: r.sets, rest_s: r.rest_s },
  }))
  const steps: CoachStep[] = []
  rows.forEach((r, position) => r.prescription.sets.forEach((set, i) => steps.push(step(steps.length, position, i + 1, r.prescription.sets.length, specs[position].name, set, set.time_s ?? null, r.prescription.rest_s))))
  if (steps.length > 0) steps[steps.length - 1].rest_after_s = null
  return {
    ...b,
    snapshot: { ...b.snapshot, rows },
    progress: rows.map((r) => ({ position: r.position, sets_planned: r.prescription.sets.length, sets_logged: 0, outcome: null })),
    coach: { ...b.coach, steps, totals: { ...b.coach.totals, steps: steps.length } },
  }
}
/** Intervaller 8 × 60 s (rest 30), Knäböj 2 × 5 @ 80 kg, Rodd 2 × 8 @ 40 kg. */
const intervals = () => sessionOf([
  { name: 'Intervaller', sets: Array.from({ length: 8 }, () => timed(60)), rest_s: 30 },
  { name: 'Knäböj', sets: [kg(5, 80), kg(5, 80)], rest_s: 120 },
  { name: 'Rodd', sets: [kg(8, 40), kg(8, 40)], rest_s: 90 },
])
const done = (position: number, set_number: number, extra: Partial<SetLog> = {}): SetLog => ({
  id: `d-${position}-${set_number}`, exercise_id: `ex${position + 1}`, workout_exercise_id: `we${position + 1}`, position, set_number, outcome: 'done',
  reps: null, weight_kg: null, time_s: null, distance_m: null, rpe: null, rir: null, adjustment_note: null, prescribed: null, logged_at: '', ...extra,
})
const openCard = () => screen.getAllByTestId('exercise-card').find((c) => c.getAttribute('data-open') === 'true')
const openName = () => openCard()?.querySelector('.font-display')?.textContent
const bar = () => screen.getByTestId('player-bar')
const toast = () => screen.getByTestId('player-toast')

describe('SessionPage — you never get stuck (the owner\'s list §10)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    localStorage.clear()
    session = base(); original = null; refreshFailed = false; writes.length = 0; completed.length = 0; adjustments.length = 0; discarded.length = 0
    tapGuard.ms = 0
  })
  afterEach(() => { vi.useRealTimers(); tapGuard.ms = 0 })

  it('the bug, reproduced and fixed — scenario 1: interval 3 of 8 stopped at 40 of 60 s, "Nästa" on the running clock: the 40 s are saved, the rest is skipped (never done), the next exercise is in hand; Ångra takes the skip back', () => {
    session = { ...intervals(), logs: [done(0, 1, { time_s: 60 }), done(0, 2, { time_s: 60 })] }
    vi.useFakeTimers()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Starta 1:00' }))
    const clock = screen.getByTestId('coach-screen')
    expect(clock.getAttribute('data-mode')).toBe('work')
    act(() => { vi.advanceTimersByTime(40_000) })
    // "Nästa" is on the running clock — one tap
    fireEvent.click(within(clock).getByTestId('clock-next'))
    expect(writes).toEqual([{ position: 0, setNumber: 3, input: { time_s: 40 } }])
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: false }])
    expect(screen.queryByTestId('coach-screen')).toBeNull()
    expect(openName()).toBe('Knäböj')
    expect(within(screen.getByTestId('set-editor')).getByText('Set 1 av 2')).toBeTruthy()
    expect(within(toast()).getByText('0:40 av 1:00 sparat · Resten av Intervaller hoppades över')).toBeTruthy()
    // the skipped sets read as skipped, not done
    const skipped = session.logs.filter((l) => l.position === 0 && l.outcome === 'skipped').map((l) => l.set_number)
    expect(skipped).toEqual([4, 5, 6, 7, 8])
    fireEvent.click(within(toast()).getByRole('button', { name: 'Ångra' }))
    expect(writes.slice(1)).toEqual([4, 5, 6, 7, 8].map((n) => ({ position: 0, setNumber: n, input: null })))
    expect(openName()).toBe('Intervaller')
  })

  it('scenario 1 (paused): the clock minimised and paused — "Nästa" is still on the dock and saves the time done before the pause', () => {
    session = intervals()
    vi.useFakeTimers()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Starta 1:00' }))
    act(() => { vi.advanceTimersByTime(25_000) })
    fireEvent.click(screen.getByRole('button', { name: 'Visa passet' }))
    const dock = screen.getByTestId('coach-dock')
    fireEvent.click(within(dock).getByRole('button', { name: 'Pausa' }))
    act(() => { vi.advanceTimersByTime(60_000) })
    expect(within(dock).getByText('Pausad')).toBeTruthy()
    fireEvent.click(within(dock).getByRole('button', { name: 'Nästa övning' }))
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { time_s: 25 } }])
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: false }])
    expect(openName()).toBe('Knäböj')
  })

  it('the second dead end, fixed: ticking another set while a timed set runs (clock minimised) saves the running set with its time instead of dropping it', () => {
    session = intervals()
    vi.useFakeTimers()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Starta 1:00' }))
    act(() => { vi.advanceTimersByTime(30_000) })
    fireEvent.click(screen.getByRole('button', { name: 'Visa passet' }))
    fireEvent.click(within(screen.getAllByTestId('exercise-card')[1]).getAllByRole('button')[0]) // open Knäböj
    fireEvent.click(klar())
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { time_s: 30 } }, { position: 1, setNumber: 1, input: { reps: 5, weight_kg: 80 } }])
  })

  it('"Nästa" is one tap away in every state: no clock, work, work minimised, paused, rest, rest minimised — and the menu holds every other way out', () => {
    session = intervals()
    vi.useFakeTimers()
    renderPage()
    const nextButtons = () => [screen.queryByTestId('player-next'), screen.queryByTestId('dock-next'), screen.queryByTestId('clock-next')].filter(Boolean)
    expect(nextButtons()).toHaveLength(1) // no clock: the bar
    fireEvent.click(screen.getByRole('button', { name: 'Starta 1:00' }))
    expect(nextButtons()).toHaveLength(1) // work, full clock
    fireEvent.click(within(screen.getByTestId('coach-screen')).getByRole('button', { name: 'Pausa' }))
    expect(nextButtons()).toHaveLength(1) // paused
    fireEvent.click(screen.getByRole('button', { name: 'Visa passet' }))
    expect(nextButtons()).toHaveLength(1) // paused, minimised
    fireEvent.click(within(screen.getByTestId('coach-dock')).getByRole('button', { name: 'Fortsätt' }))
    act(() => { vi.advanceTimersByTime(61_000) })
    expect(screen.getByTestId('coach-dock').getAttribute('data-mode')).toBe('rest')
    expect(nextButtons()).toHaveLength(1) // rest, minimised
    fireEvent.click(screen.getByTestId('coach-dock').querySelector('button')!) // open the full clock
    expect(nextButtons()).toHaveLength(1) // rest, full clock
    // the menu from the full clock: pause, skip the rest, next, previous, later, swap, end
    fireEvent.click(screen.getByTestId('clock-menu'))
    const menu = screen.getByTestId('session-menu')
    for (const name of ['Pausa klockan', 'Hoppa över vilan', 'Nästa övning', 'Föregående övning', 'Gör övningen senare', 'Byt övning', 'Avsluta passet']) expect(within(menu).getByRole('button', { name: new RegExp(name) })).toBeTruthy()
  })

  it('scenario 2: an exercise done later (the rack is taken) — nothing is skipped, it moves last, the next one is in hand; Ångra puts it back', () => {
    renderPage()
    fireEvent.click(within(bar()).getByRole('button', { name: 'Mer' }))
    fireEvent.click(within(screen.getByTestId('session-menu')).getByRole('button', { name: 'Gör övningen senare' }))
    expect(adjustments).toEqual([{ kind: 'order', order: [1, 0] }])
    expect(writes).toEqual([])
    expect(screen.getAllByTestId('exercise-card').map((c) => c.querySelector('.font-display')?.textContent)).toEqual(['Planka', 'Knäböj'])
    expect(openName()).toBe('Planka')
    expect(within(toast()).getByText('Knäböj görs sist')).toBeTruthy()
    fireEvent.click(within(toast()).getByRole('button', { name: 'Ångra' }))
    expect(adjustments[1]).toEqual({ kind: 'order', order: [0, 1] })
  })

  it('scenario 2: a whole exercise skipped, then taken back up with "Föregående övning" — a skipped set is done after all and rests like a new one', () => {
    renderPage()
    fireEvent.click(screen.getByTestId('player-next'))
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: false }])
    expect(openName()).toBe('Planka')
    fireEvent.click(within(bar()).getByRole('button', { name: 'Föregående övning' }))
    expect(openName()).toBe('Knäböj')
    const editor = screen.getByTestId('set-editor')
    expect(within(editor).getByRole('button', { name: 'Ångra' })).toBeTruthy() // un-skip
    fireEvent.click(within(editor).getByRole('button', { name: 'Klar' }))
    expect(writes).toEqual([{ position: 0, setNumber: 2, input: { reps: 5, weight_kg: 80 } }])
    expect(screen.getByTestId('coach-dock').getAttribute('data-mode')).toBe('rest')
  })

  it('scenario 3: an exercise swapped during the session — picked from the list, Ångra puts the planned one back; the card says what it replaced', () => {
    renderPage()
    fireEvent.click(within(bar()).getByRole('button', { name: 'Mer' }))
    fireEvent.click(within(screen.getByTestId('session-menu')).getByRole('button', { name: 'Byt övning' }))
    fireEvent.click(within(screen.getByTestId('swap-sheet')).getByRole('button', { name: 'Benpress' }))
    expect(adjustments).toEqual([{ kind: 'swap', position: 0, exerciseId: 'ex9' }])
    expect(within(toast()).getByText('Bytt till Benpress')).toBeTruthy()
    fireEvent.click(within(toast()).getByRole('button', { name: 'Ångra' }))
    expect(adjustments[1]).toEqual({ kind: 'swap', position: 0, exerciseId: null })
    cleanup()
    const b = base()
    setSession({ ...b, snapshot: { ...b.snapshot, rows: [{ ...b.snapshot.rows[0], exercise_id: 'ex9', exercise: { id: 'ex9', name: 'Benpress', load_type: 'weight', movement_pattern: 'squat' }, swapped_from: b.snapshot.rows[0].exercise }, b.snapshot.rows[1]] } })
    renderPage()
    expect(screen.getByTestId('swapped-from').textContent).toBe('I stället för Knäböj')
  })

  it('scenario 4: a circuit ended after round 2 of 3 — "Nästa" skips the rest of the whole block; one exercise skipped in one round skips only that set', () => {
    const s0 = sessionOf([
      { name: 'Bänk', sets: [kg(10, 20), kg(10, 20), kg(10, 20)], rest_s: 0, group: 'a' },
      { name: 'Rodd', sets: [kg(10, 20), kg(10, 20), kg(10, 20)], rest_s: 60, group: 'a' },
      { name: 'Planka', sets: [timed(45)], rest_s: 30 },
    ])
    // the server's superset order: A1 1, A2 1, A1 2, A2 2, …
    const order = [[0, 1], [1, 1], [0, 2], [1, 2], [0, 3], [1, 3], [2, 1]]
    s0.coach.steps = order.map(([p, n], i) => ({ ...s0.coach.steps.find((st) => st.position === p && st.set_number === n)!, index: i, group: p < 2 ? 'A' : null, round: p < 2 ? n : null }))
    session = { ...s0, logs: [done(0, 1), done(1, 1), done(0, 2)] }
    renderPage()
    // round 2: Rodd is skipped in this round only
    fireEvent.click(within(screen.getByTestId('set-editor')).getByRole('button', { name: 'Hoppa över' }))
    expect(writes).toEqual([{ position: 1, setNumber: 2, input: { skipped: true } }])
    // end the circuit after round 2
    fireEvent.click(screen.getByTestId('player-next'))
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: true }])
    expect(openName()).toBe('Planka')
  })

  it('scenario 5: more sets than planned survive a reload; fewer — "Nästa" after set 1 of 2 skips the rest', () => {
    const { unmount } = renderPage()
    fireEvent.click(within(screen.getAllByTestId('exercise-card')[0]).getByRole('button', { name: 'Lägg till set' }))
    expect(within(screen.getByTestId('set-editor')).getByText('Extra set 3')).toBeTruthy()
    unmount() // the page is reloaded
    renderPage()
    fireEvent.click(screen.getAllByTestId('exercise-card')[0].querySelector('button')!)
    expect(screen.getAllByTestId('set-row').length + 1).toBe(3) // two rows + the one in hand
    cleanup()
    session = { ...base(), logs: [done(0, 1, { reps: 5, weight_kg: 80 })] }
    renderPage()
    fireEvent.click(screen.getByTestId('player-next'))
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: false }])
  })

  it('scenario 6: forgot to stop the clock — the time of a logged set is corrected afterwards', () => {
    session = { ...intervals(), logs: [done(0, 1, { time_s: 180 })] }
    renderPage()
    fireEvent.click(screen.getAllByTestId('set-row')[0])
    const editor = screen.getByTestId('set-editor')
    fireEvent.change(within(editor).getByRole('textbox', { name: 'Tid (s)' }), { target: { value: '60' } })
    fireEvent.click(within(editor).getByRole('button', { name: 'Spara' }))
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { time_s: 60 } }])
  })

  it('scenarios 7 and 8: the screen locked, the app killed — the clock shows the right time when the player comes back', () => {
    session = intervals()
    vi.useFakeTimers()
    const { unmount } = renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Starta 1:00' }))
    act(() => { vi.advanceTimersByTime(5_000) })
    unmount() // locked / another app / crashed
    vi.advanceTimersByTime(15_000)
    renderPage()
    expect(within(screen.getByTestId('coach-dock')).getByRole('timer').textContent).toBe('0:40')
    expect(screen.getByTestId('dock-next')).toBeTruthy()
  })

  it('scenario 10: a session open for days asks what to do — go on now, or save it dated by its last set', async () => {
    const start = Date.now() - 3 * 86_400_000
    session = { ...base(), started_at: new Date(start).toISOString(), logs: [done(0, 1, { reps: 5, weight_kg: 80, logged_at: new Date(start + 30 * 60_000).toISOString() })] }
    const { unmount } = renderPage()
    const sheet = screen.getByTestId('stale-sheet')
    expect(within(sheet).getByText(/Du startade det/)).toBeTruthy()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Fortsätt träna nu' }))
    expect(screen.queryByTestId('stale-sheet')).toBeNull()
    // the finish sheet counts start → last set, not three days
    fireEvent.click(screen.getByRole('button', { name: 'Avsluta passet' }))
    expect(within(screen.getByTestId('complete-sheet')).getByText('30:00')).toBeTruthy()
    unmount()
    renderPage()
    fireEvent.click(within(screen.getByTestId('stale-sheet')).getByRole('button', { name: /Spara som klart/ }))
    await waitFor(() => expect(completed).toEqual([{ rpe_session: null, athlete_notes: null }]))
  })

  it('scenario 11: "Nästa" on the last exercise goes to the finish: Spara och avsluta / Fortsätt senare / Släng passet — only Släng asks', async () => {
    session = { ...base(), logs: [done(0, 1), done(0, 2)] }
    renderPage()
    expect(within(bar()).getByTestId('player-next').textContent).toBe('Till avslutet')
    fireEvent.click(screen.getByTestId('player-next'))
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 1, block: false }])
    const sheet = screen.getByTestId('complete-sheet')
    expect(within(sheet).getByRole('button', { name: 'Spara och avsluta' })).toBeTruthy()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Släng passet' }))
    expect(discarded).toEqual([])
    fireEvent.click(within(screen.getByTestId('discard-confirm')).getByRole('button', { name: 'Släng' }))
    await waitFor(() => expect(discarded).toEqual(['s1']))
    await waitFor(() => expect(screen.getByText('today page')).toBeTruthy())
  })

  it('scenario 11: "Fortsätt senare" leaves the session open and goes to Idag', async () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Avsluta passet' }))
    fireEvent.click(within(screen.getByTestId('complete-sheet')).getByRole('button', { name: 'Fortsätt senare' }))
    await waitFor(() => expect(screen.getByText('today page')).toBeTruthy())
    expect(completed).toEqual([])
    expect(discarded).toEqual([])
  })

  it('scenario 12: a double tap moves one step — Klar ticks one set, Nästa skips one exercise', () => {
    tapGuard.ms = 450
    renderPage()
    const button = klar()
    fireEvent.click(button)
    fireEvent.click(klar())
    expect(writes).toHaveLength(1)
    expect(within(screen.getByTestId('set-editor')).getByText('Set 2 av 2')).toBeTruthy()
    cleanup()
    localStorage.clear() // the rest clock of the first part
    session = intervals()
    renderPage()
    fireEvent.click(screen.getByTestId('player-next'))
    fireEvent.click(screen.getByTestId('player-next'))
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: false }])
    expect(openName()).toBe('Knäböj')
  })
})
