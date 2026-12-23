import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { onlineManager } from '@tanstack/react-query'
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
const restarted: string[] = []
let refuseRestart = false
/** The ticks before a restart or a discard are still on their way: it is sent when they are through — unless it was taken back. */
let slowLine: Promise<void> | null = null
const throwAway = async (p: { sessionId: string; wanted: () => boolean }) => { await slowLine; if (!p.wanted()) throw new Error('cancelled'); return p.sessionId }
const completed: unknown[] = []
/** What reached the server, in order: "set 0:1", "complete". */
const order: string[] = []
/** The next complete is refused (bad signal). */
let refuseComplete = false
/** Ticks the server never got: "position:set". */
const failing = new Set<string>()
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
  order.push(`set ${p.position}:${p.setNumber}`)
  const others = session.logs.filter((l) => !(l.position === p.position && l.set_number === p.setNumber))
  const row = session.snapshot.rows.find((r) => r.position === p.position)!
  const log: SetLog | null = p.input === null ? null : {
    id: `l-${p.position}-${p.setNumber}`, exercise_id: row.exercise_id, workout_exercise_id: row.workout_exercise_id, position: p.position, set_number: p.setNumber,
    outcome: p.input.skipped ? 'skipped' : 'done', reps: p.input.reps ?? null, weight_kg: p.input.weight_kg ?? null, time_s: p.input.time_s ?? null, distance_m: p.input.distance_m ?? null,
    rpe: null, rir: null, adjustment_note: null, prescribed: null, logged_at: '',
  }
  setSession({ ...session, logs: log ? [...others, log] : others })
}

/** A mocked write hook: the player may use either form of the mutation. */
const mutation = <P,>(apply: (p: P) => void) => ({ isPending: false, mutate: apply, mutateAsync: async (p: P) => { apply(p); return session } })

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
    useLogSet: () => ({ ...mutation(applyWrite), mutateAsync: async (p: Parameters<typeof applyWrite>[0]) => {
      if (failing.has(`${p.position}:${p.setNumber}`)) throw new Error('no signal')
      applyWrite(p)
      return session
    } }),
    useBlockResult: () => ({ isPending: false, mutate: vi.fn() }),
    useRecordVerdict: () => ({ isPending: false, mutateAsync: async (p: unknown) => { verdicts.push(p); return session } }),
    useCompleteSession: () => ({ isPending: false, mutateAsync: async (p: unknown) => { if (refuseComplete) throw new Error('no signal'); completed.push(p); order.push('complete'); return session } }),
    useAdjustSession: () => mutation(applyAdjust),
    useDiscardSession: () => ({ isPending: false, mutateAsync: async (p: Parameters<typeof throwAway>[0]) => { const id = await throwAway(p); discarded.push(id); return { id, deleted: true } } }),
    useRestartSession: () => ({ isPending: false, mutateAsync: async (p: Parameters<typeof throwAway>[0]) => { const id = await throwAway(p); if (refuseRestart) throw new Error('no signal'); restarted.push(id); setSession({ ...session, id: 's2', logs: [], row_order: undefined }); return session } }),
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

function Today() {
  return <p data-testid="today" data-state={JSON.stringify(useLocation().state)}>today page</p>
}
function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/o/o1/train/session/s1']}>
      <Routes>
        <Route path="/o/o1/train/session/:sessionId" element={<SessionPage />} />
        <Route path="/o/o1/train" element={<Today />} />
      </Routes>
    </MemoryRouter>,
  )
}
const klar = () => within(screen.getByTestId('set-editor')).getByRole('button', { name: 'Klar' })

describe('SessionPage — the player', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    localStorage.clear()
    session = base(); original = null; refreshFailed = false; writes.length = 0; verdicts.length = 0; completed.length = 0; order.length = 0; refuseComplete = false; failing.clear(); uploads.length = 0; removals.length = 0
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
    expect(within(screen.getByTestId('set-editor')).getByText('Set 2 av 3')).toBeTruthy() // the planned one comes first
    fireEvent.click(klar())
    expect(within(screen.getByTestId('set-editor')).getByText('Extra set 3')).toBeTruthy()
    fireEvent.click(klar())
    expect(writes.slice(4)).toMatchObject([{ position: 0, setNumber: 2 }, { position: 0, setNumber: 3, input: { reps: 5, weight_kg: 80 } }])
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
    expect(within(rows[0]).getByText('4 × 82,5 kg · RPE 9')).toBeTruthy()
    expect(within(rows[0]).getByText('Tungt')).toBeTruthy()
    expect(within(rows[1]).getByText('Ej besvarad')).toBeTruthy()
  })
})

// ── the owner's list §10: you never get stuck in a session (docs/SESSION-PLAYER-STATES.md) ──

const free = { kind: 'free' as const }
const timed = (time_s: number) => ({ time_s, load: free })
type RowSpec = { name: string; sets: CoachStep['set'][]; rest_s?: number; group?: string }
/** A session from rows, with the coach script the server would give it (a superset in rounds, no rest inside a round unless it is written). */
function sessionOf(specs: RowSpec[]): Session {
  const b = base()
  const rows = specs.map((r, position) => ({
    position, workout_exercise_id: `we${position + 1}`, exercise_id: `ex${position + 1}`,
    exercise: { id: `ex${position + 1}`, name: r.name, load_type: r.sets.every((x) => x.time_s) ? 'time' : 'weight', movement_pattern: 'other' },
    superset_group: r.group ?? null, prescription: { sets: r.sets, ...(r.rest_s === undefined ? {} : { rest_s: r.rest_s }) },
  }))
  const steps: CoachStep[] = []
  const seen = new Set<string>()
  for (const r of rows) {
    const g = r.superset_group
    if (g && seen.has(g)) continue
    if (g) seen.add(g)
    const block = g ? rows.filter((x) => x.superset_group === g) : [r]
    for (let n = 1; n <= Math.max(...block.map((x) => x.prescription.sets.length)); n++) {
      const members = block.filter((x) => x.prescription.sets.length >= n)
      members.forEach((x, i) => {
        const set = x.prescription.sets[n - 1]
        // the last of a round rests as the block's last row does, also when that one has no set left
        const rest = i < members.length - 1 ? set.rest_s ?? x.prescription.rest_s ?? 0 : (x === block.at(-1) ? set.rest_s : null) ?? block.at(-1)!.prescription.rest_s ?? null
        steps.push({ ...step(steps.length, x.position, n, x.prescription.sets.length, specs[x.position].name, set, set.time_s ?? null, rest), group: g, round: g ? n : null })
      })
    }
  }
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
const openCard = () => screen.queryAllByTestId('exercise-card').find((c) => c.getAttribute('data-open') === 'true')
const openName = () => openCard()?.querySelector('.font-display')?.textContent
// a superset is one card (SupersetCard): a line per round, and the exercises of the round in hand over one button
const superset = () => screen.getByTestId('superset-card')
const lines = () => within(screen.getByTestId('set-editor')).getAllByTestId('superset-exercise')
const lineOf = (name: string) => lines().find((l) => l.querySelector('.font-semibold')?.textContent === name)!
const unfold = (name: string) => { if (lineOf(name).getAttribute('data-unfolded') === 'false') fireEvent.click(lineOf(name).querySelector('button')!) }
const roundRow = (n: number) => within(superset()).getAllByTestId('round-row').find((r) => r.getAttribute('aria-label')?.startsWith(`Varv ${n} av `))!
/** The round and the exercises in hand: "Varv 1 av 3: Front + Back". */
const inHand = () => `${screen.getByTestId('set-editor').querySelector('p')?.textContent}: ${lines().map((l) => l.querySelector('.font-semibold')?.textContent).join(' + ')}`
/** The set in hand of an exercise of its own, or the exercises of the superset that are. */
const handName = () => openName() ?? lines().map((l) => l.querySelector('.font-semibold')?.textContent).join(' + ')
/** A field of one exercise of the superset, unfolded first. */
const fieldOf = (name: string, label: string) => { unfold(name); return within(lineOf(name)).getByRole('textbox', { name: label }) as HTMLInputElement }
const sent = () => writes.map((w) => `${w.position}:${w.setNumber}`)
const bar = () => screen.getByTestId('player-bar')
const toast = () => screen.getByTestId('player-toast')

describe('SessionPage — you never get stuck (the owner\'s list §10)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    localStorage.clear()
    session = base(); original = null; refreshFailed = false; writes.length = 0; completed.length = 0; order.length = 0; refuseComplete = false; failing.clear(); adjustments.length = 0; discarded.length = 0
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
    // the round is over with it: it rests as a round does
    expect(within(screen.getByTestId('coach-dock')).getByRole('timer').textContent).toBe('1:00')
    // end the circuit after round 2
    fireEvent.click(screen.getByTestId('dock-next'))
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: true }])
    expect(openName()).toBe('Planka')
  })

  it('scenario 5: more sets than planned survive a reload; fewer — "Nästa" after set 1 of 2 skips the rest', () => {
    const { unmount } = renderPage()
    fireEvent.click(within(screen.getAllByTestId('exercise-card')[0]).getByRole('button', { name: 'Lägg till set' }))
    expect(within(screen.getByTestId('set-editor')).getByText('Set 1 av 3')).toBeTruthy()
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

// ── the clock, the card in hand and the buttons say the same thing (docs/SESSION-PLAYER-STATES.md) ──

const maxReps = (time_s: number) => ({ time_s, max: 'reps' as const, load: free })
const carry = (time_s: number, value: number) => ({ time_s, load: { kind: 'kg' as const, value } })
const cardOf = (name: string) => screen.getAllByTestId('exercise-card').find((c) => c.querySelector('.font-display')?.textContent === name)!
const openCardOf = (name: string) => fireEvent.click(cardOf(name).querySelector('button')!)
const dock = () => screen.getByTestId('coach-dock')
const clockNow = () => screen.queryByTestId('coach-screen') ?? screen.queryByTestId('coach-dock')
const clockLine = () => clockNow()?.textContent ?? 'no clock'
const pass = (seconds: number) => { for (let i = 0; i < seconds; i++) act(() => { vi.advanceTimersByTime(1000) }) }
const minimise = () => fireEvent.click(screen.getByRole('button', { name: 'Visa passet' }))
const tap = (name: string | RegExp, inside: HTMLElement = document.body) => fireEvent.click(within(inside).getAllByRole('button', { name })[0])
const field = (name: string) => within(screen.getByTestId('set-editor')).getByRole('textbox', { name }) as HTMLInputElement
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } })
const menu = (name: string | RegExp) => {
  tap('Mer')
  tap(name, screen.getByTestId('session-menu'))
}

describe('SessionPage — the clock and the set in hand agree', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    localStorage.clear()
    original = null; refreshFailed = false; writes.length = 0; completed.length = 0; order.length = 0; refuseComplete = false; failing.clear(); adjustments.length = 0; discarded.length = 0
    tapGuard.ms = 0
    vi.useFakeTimers({ now: new Date('2026-12-22T18:00:00Z') })
  })
  afterEach(() => { cleanup(); vi.useRealTimers() })

  const squats = () => sessionOf([
    { name: 'Front', sets: [kg(5, 60), kg(5, 60)], rest_s: 0, group: 'A' },
    { name: 'Back', sets: [kg(5, 80), kg(5, 80)], rest_s: 120, group: 'A' },
    { name: 'Bench', sets: [kg(5, 50), kg(5, 50)], rest_s: 90 },
    { name: 'Row', sets: [kg(8, 40)], rest_s: 60 },
  ])

  it('"Nästa övning" while resting after a finished exercise goes to the one the clock names, and skips nothing', () => {
    session = { ...squats(), logs: [done(0, 1), done(1, 1)] }
    renderPage()
    expect(screen.getByTestId('player-next').textContent).toBe('Hoppa över resten av supersetet')
    fireEvent.click(klar()) // the last round of the superset
    expect(screen.getByTestId('dock-next').getAttribute('aria-label')).toBe('Nästa övning')
    expect(within(dock()).getByText(/^Sedan: Bench/)).toBeTruthy()
    fireEvent.click(screen.getByTestId('dock-next'))
    expect(adjustments).toEqual([])
    expect(openName()).toBe('Bench')
    expect(clockNow()).toBeNull()
    expect(screen.queryByTestId('player-toast')).toBeNull()
    // from here it is the exercise in hand: Nästa skips it
    fireEvent.click(screen.getByTestId('player-next'))
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 2, block: false }])
  })

  it('… also when the coming exercise is the last one: the button does not say "Till avslutet" before it has begun', () => {
    session = { ...base(), logs: [done(0, 1)] }
    renderPage()
    fireEvent.click(klar())
    expect(screen.getByTestId('dock-next').getAttribute('aria-label')).toBe('Nästa övning')
    fireEvent.click(screen.getByTestId('dock-next'))
    expect(adjustments).toEqual([])
    expect(openName()).toBe('Planka')
    expect(screen.queryByTestId('complete-sheet')).toBeNull()
  })

  const circuit = () => sessionOf([
    { name: 'Plank', sets: [timed(60), timed(60)], rest_s: 0, group: 'A' },
    { name: 'Side', sets: [timed(60), timed(60)], rest_s: 30, group: 'A' },
    { name: 'Bench', sets: [kg(5, 50), kg(5, 50)], rest_s: 90 },
    { name: 'Row', sets: [kg(8, 40)], rest_s: 60 },
  ])

  it('"Hoppa över övningen" on another card leaves the running set alone and comes back to it', () => {
    session = circuit()
    renderPage()
    tap('Starta 1:00'); pass(40); minimise()
    openCardOf('Bench')
    tap('Hoppa över övningen')
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 2, block: false }])
    expect(writes).toEqual([])
    expect(dock().getAttribute('data-mode')).toBe('work')
    expect(handName()).toBe('Plank')
    tap('Ångra', toast())
    expect(writes).toEqual([{ position: 2, setNumber: 1, input: null }, { position: 2, setNumber: 2, input: null }])
    expect(handName()).toBe('Plank')
  })

  it('… and during a rest the rest goes on', () => {
    session = squats()
    renderPage()
    fireEvent.click(klar()); pass(20)
    openCardOf('Row')
    tap('Hoppa över övningen')
    expect(within(dock()).getByRole('timer').textContent).toBe('1:40')
    expect(inHand()).toBe('Varv 2 av 2: Front + Back')
  })

  it('… the rest of a superset skipped while one of its sets runs: that set is saved with its time, and Ångra leaves it saved', () => {
    session = circuit()
    renderPage()
    tap('Starta 1:00'); pass(40)
    expect(screen.getByTestId('clock-next').textContent).toBe('Hoppa över resten av supersetet')
    fireEvent.click(screen.getByTestId('clock-next'))
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { time_s: 40 } }])
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: true }])
    expect(openName()).toBe('Bench')
    tap('Ångra', toast())
    expect(sent().slice(1)).toEqual(['1:1', '0:2', '1:2'])
  })

  const kettlebell = (loads: CoachStep['set'][], rest_s = 20) => {
    const s = sessionOf([{ name: 'KB', sets: loads, rest_s }, { name: 'Row', sets: [kg(8, 40)], rest_s: 60 }])
    s.snapshot.rows[0].exercise.load_type = 'weight'
    return s
  }
  const kilos = () => writes.map((w) => w.input?.weight_kg)

  it.each([['a rest between', 20], ['no rest between', 0]])('kilos changed on a timed set come along to the sets the clock starts by itself (%s)', (_name, rest) => {
    session = kettlebell([carry(40, 24), carry(40, 24), carry(40, 24)], rest)
    renderPage()
    type('Vikt (kg)', '32')
    tap('Starta 0:40'); pass(200)
    expect(writes.map((w) => w.input?.time_s)).toEqual([40, 40, 40])
    expect(kilos()).toEqual([32, 32, 32])
    // the question about unlikely kilos was for the set where they were typed
    expect(writes.map((w) => !!w.input?.confirmed)).toEqual([false, true, true])
  })

  it('… with a free load too, never over a plan that asks for other kilos, and never with reps nobody did', () => {
    session = kettlebell([timed(40), timed(40)])
    renderPage()
    type('Vikt (kg)', '32')
    tap('Starta 0:40'); pass(110)
    expect(kilos()).toEqual([32, 32])
    cleanup(); writes.length = 0; localStorage.clear()
    session = kettlebell([carry(40, 20), carry(40, 25), carry(40, 30)])
    renderPage()
    tap('Starta 0:40'); pass(170)
    expect(kilos()).toEqual([20, 25, 30])
    cleanup(); writes.length = 0; localStorage.clear()
    session = kettlebell([maxReps(40), maxReps(40)])
    renderPage()
    tap('Starta 0:40'); pass(41)
    type('Reps', '12'); type('Vikt (kg)', '16')
    tap('Spara'); pass(65)
    expect(writes.at(-1)).toMatchObject({ setNumber: 2, input: { time_s: 40, weight_kg: 16 } })
    expect(writes.at(-1)!.input).not.toHaveProperty('reps')
  })

  it('what is typed for a set counts whoever starts its clock: kilos changed in the rest, while it runs, or the time itself', () => {
    session = kettlebell([carry(40, 24), carry(40, 24), carry(40, 24)])
    const page = renderPage()
    tap('Starta 0:40'); pass(41); minimise()
    type('Vikt (kg)', '28')
    pass(20) // the clock starts set 2 by itself
    expect(field('Vikt (kg)').value).toBe('28')
    page.unmount(); renderPage() // also over a reload
    pass(40)
    expect(kilos()).toEqual([24, 28])
    type('Vikt (kg)', '30'); type('Tid (s)', '55')
    pass(20)
    expect(within(clockNow()!).getByRole('timer').textContent).toMatch(/^0:5[45]$/)
    type('Vikt (kg)', '32')
    pass(56)
    expect(writes.at(-1)).toEqual({ position: 0, setNumber: 3, input: { weight_kg: 32, time_s: 55 } })
  })

  it('… also when the set is ended early, or saved because another one is ticked', () => {
    session = kettlebell([carry(40, 24), carry(40, 24)])
    renderPage()
    tap('Starta 0:40'); pass(10); minimise()
    type('Vikt (kg)', '28')
    menu('Avsluta setet nu')
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { weight_kg: 28, time_s: 10 } }])
    tap('Starta 0:40'); pass(15); minimise()
    type('Vikt (kg)', '20')
    fireEvent.click(cardOf('Row').querySelector('button')!)
    fireEvent.click(klar())
    expect(writes[1]).toEqual({ position: 0, setNumber: 2, input: { weight_kg: 20, time_s: 15 } })
  })

  it('… and in a superset', () => {
    session = sessionOf([
      { name: 'Carry', sets: [carry(40, 24), carry(40, 24)], rest_s: 0, group: 'A' },
      { name: 'Side', sets: [timed(20), timed(20)], rest_s: 60, group: 'A' },
      { name: 'Bench', sets: [kg(5, 50)], rest_s: 60 },
    ])
    session.snapshot.rows[0].exercise.load_type = 'weight'
    renderPage()
    tap('Starta 0:40'); pass(61); minimise()
    expect(inHand()).toBe('Varv 2 av 2: Carry')
    fireEvent.change(fieldOf('Carry', 'Vikt (kg)'), { target: { value: '28' } })
    pass(61)
    expect(clockNow()?.getAttribute('data-mode')).toBe('work')
    pass(40)
    expect(writes[2]).toEqual({ position: 0, setNumber: 2, input: { weight_kg: 28, time_s: 40 } })
  })

  it('… and a reload while the clock runs keeps them', () => {
    session = kettlebell([carry(40, 24), carry(40, 24)])
    const page = renderPage()
    type('Vikt (kg)', '32')
    tap('Starta 0:40'); pass(5)
    page.unmount()
    renderPage(); pass(36)
    expect(kilos()).toEqual([32])
  })

  it('an added timed set runs on the clock like the others: "Starta" never ticks it off by itself', () => {
    session = { ...sessionOf([{ name: 'Plank', sets: [timed(40)], rest_s: 60 }, { name: 'Row', sets: [kg(8, 40)], rest_s: 60 }]), logs: [done(0, 1, { time_s: 40 })] }
    renderPage()
    openCardOf('Plank')
    tap('Lägg till set')
    expect(screen.getByText('Extra set 2')).toBeTruthy()
    tap('Starta 0:40')
    expect(writes).toEqual([])
    expect(clockNow()?.getAttribute('data-mode')).toBe('work')
    pass(41)
    expect(writes).toEqual([{ position: 0, setNumber: 2, input: { time_s: 40 } }])
    expect(clockNow()?.getAttribute('data-mode')).toBe('rest')
  })

  it('an exercise done out of order stays in hand until it is finished: the page opens the set the clock names', () => {
    session = squats()
    renderPage()
    openCardOf('Bench')
    fireEvent.click(klar())
    expect(within(dock()).getByText('Sedan: Set 2 · 5 × 50 kg')).toBeTruthy()
    expect(openName()).toBe('Bench')
    fireEvent.click(klar())
    expect(writes.map((w) => `${w.position}:${w.setNumber}`)).toEqual(['2:1', '2:2'])
    // finished: on in the order, and what was left behind comes last
    expect(within(dock()).getByText(/^Sedan: Row/)).toBeTruthy()
    expect(openName()).toBe('Row')
    fireEvent.click(klar())
    expect(handName()).toBe('Front + Back')
    expect(within(dock()).getByText('Sedan: Varv 1 av 2 · Front + Back')).toBeTruthy()
  })

  it('… and after a reload during the rest', () => {
    session = squats()
    const page = renderPage()
    openCardOf('Bench')
    fireEvent.click(klar())
    page.unmount()
    renderPage()
    expect(within(dock()).getByText('Sedan: Set 2 · 5 × 50 kg')).toBeTruthy()
    expect(openName()).toBe('Bench')
  })

  it('a timed superset begun with its second exercise does not pass over round 1 of the first', () => {
    session = circuit()
    renderPage()
    fireEvent.click(within(superset()).getAllByTestId('set-row')[0]) // Side waits under Plank
    expect(inHand()).toBe('Varv 1 av 2: Side')
    tap('Starta 1:00')
    expect(clockLine()).toContain('Side')
    pass(61); pass(31)
    expect(clockLine()).toContain('Plank')
    expect(clockLine()).toContain('Varv 1 av 2')
  })

  it('a round added to a superset is done before the next exercise, and the clock names it', () => {
    session = { ...squats(), logs: [done(0, 1, { reps: 5, weight_kg: 60 }), done(1, 1, { reps: 5, weight_kg: 80 })] }
    renderPage()
    tap('Lägg till varv', superset())
    expect(inHand()).toBe('Varv 2 av 3: Front + Back') // the last one planned stays in hand
    fireEvent.click(klar())
    expect(within(dock()).getByText('Sedan: Varv 3 av 3 · Front + Back')).toBeTruthy()
    expect(within(dock()).getByRole('timer').textContent).toBe('2:00')
    fireEvent.click(klar())
    expect(sent()).toEqual(['0:2', '1:2', '0:3', '1:3'])
    expect(writes.slice(2).map((w) => w.input)).toEqual([{ reps: 5, weight_kg: 60 }, { reps: 5, weight_kg: 80 }])
    expect(within(dock()).getByRole('timer').textContent).toBe('2:00') // the rest after the round
    expect(clockLine()).toContain('Sedan: Bench')
  })

  it('an added set logged first does not make the clock pass over the planned ones, and rests as the sets do', () => {
    session = sessionOf([{ name: 'Bench', sets: [{ ...kg(5, 50), rest_s: 90 }, { ...kg(5, 50), rest_s: 90 }] }, { name: 'Row', sets: [kg(8, 40)], rest_s: 60 }])
    renderPage()
    tap('Lägg till set')
    fireEvent.click(cardOf('Bench').querySelectorAll('[data-testid="set-row"]')[1])
    expect(screen.getByText('Extra set 3')).toBeTruthy()
    fireEvent.click(klar())
    expect(within(dock()).getByRole('timer').textContent).toBe('1:30')
    expect(within(dock()).getByText('Sedan: Set 1 · 5 × 50 kg')).toBeTruthy()
    expect(within(screen.getByTestId('set-editor')).getByText('Set 1 av 3')).toBeTruthy()
    expect(cardOf('Bench').querySelectorAll('[data-testid="set-row"]')).toHaveLength(2) // three sets, no fourth
  })

  it('on the last exercise an added set waits for its turn: the finish sheet does not open over it', () => {
    session = { ...base(), logs: [done(0, 1), done(0, 2), done(1, 1)] }
    renderPage()
    tap('Lägg till set')
    tap('Klar utan klocka')
    expect(screen.queryByTestId('complete-sheet')).toBeNull()
    expect(within(dock()).getByRole('timer').textContent).toBe('0:30')
    expect(screen.getByText('Extra set 3')).toBeTruthy()
    // not wanted after all: nothing is left, so the finish comes up
    tap('Hoppa över', screen.getByTestId('set-editor'))
    expect(screen.getByTestId('complete-sheet')).toBeTruthy()
    expect(clockNow()).toBeNull()
  })

  it('sets are added one after the other: the one in hand is the one the clock would name, and the added timed round starts by itself', () => {
    session = { ...circuit(), logs: [done(0, 1, { time_s: 60 })] }
    renderPage()
    tap('Lägg till varv', superset())
    expect(inHand()).toBe('Varv 1 av 3: Side')
    tap('Starta 1:00'); pass(61); pass(31)
    expect(clockLine()).toContain('Varv 2 av 3')
    cleanup(); localStorage.clear()
    session = { ...base(), logs: [done(0, 1), done(0, 2)] }
    renderPage()
    openCardOf('Knäböj')
    tap('Lägg till set'); tap('Lägg till set')
    expect(within(screen.getByTestId('set-editor')).getByText('Extra set 3')).toBeTruthy()
  })

  const amrapPair = () => sessionOf([
    { name: 'Burpees', sets: [maxReps(40), maxReps(40)], rest_s: 0, group: 'A' },
    { name: 'Squats', sets: [maxReps(40), maxReps(40)], rest_s: 20, group: 'A' },
  ])

  it('correcting or skipping another set never stops the one that is running', () => {
    session = amrapPair()
    renderPage()
    tap('Starta 0:40'); pass(41)
    expect(clockLine()).toContain('Squats')
    pass(10); minimise()
    fireEvent.click(within(superset()).getAllByTestId('set-row')[0]) // Burpees, done
    type('Reps', '15')
    tap('Spara')
    expect(writes.at(-1)).toMatchObject({ position: 0, setNumber: 1, input: { reps: 15 } })
    expect(writes).toHaveLength(2)
    expect(dock().getAttribute('data-mode')).toBe('work')
    fireEvent.click(roundRow(2))
    tap('Hoppa över', screen.getByTestId('set-editor'))
    expect(writes.at(-1)).toEqual({ position: 0, setNumber: 2, input: { skipped: true } })
    expect(dock().getAttribute('data-mode')).toBe('work')
  })

  it('"max reps" sets that follow each other: the rest asks for the first one\'s number, then the next; the finish sheet says what is still missing', () => {
    session = amrapPair()
    renderPage()
    tap('Starta 0:40'); pass(81)
    expect(clockNow()?.getAttribute('data-mode')).toBe('rest')
    expect(handName()).toBe('Burpees')
    type('Reps', '15'); tap('Spara')
    expect(handName()).toBe('Squats')
    expect(inHand()).toBe('Varv 1 av 2: Squats')
    type('Reps', '20'); tap('Spara')
    expect(handName()).toBe('Burpees')
    pass(20); pass(81) // round 2, nobody writes anything
    const sheet = screen.getByTestId('complete-sheet')
    expect(within(sheet).getByTestId('finish-uncounted').textContent).toContain('2 set')
    tap('Skriv in', within(sheet).getByTestId('finish-uncounted'))
    expect(screen.queryByTestId('complete-sheet')).toBeNull()
    expect(handName()).toBe('Burpees')
    type('Reps', '14'); tap('Spara')
    expect(handName()).toBe('Squats')
    type('Reps', '18'); tap('Spara')
    fireEvent.click(screen.getByRole('button', { name: 'Avsluta passet' }))
    expect(screen.queryByTestId('finish-uncounted')).toBeNull()
  })

  it('"max reps" on a clock in a superset asks after every round, and only the kilos come along', () => {
    session = sessionOf([
      { name: 'Burpee', sets: Array.from({ length: 3 }, () => ({ ...maxReps(20), load: { kind: 'kg' as const, value: 10 } })), rest_s: 0, group: 'A' },
      { name: 'Front', sets: [kg(3, 60), kg(3, 60), kg(3, 60)], rest_s: 30, group: 'A' },
      { name: 'Row', sets: [kg(8, 40)], rest_s: 60 },
    ])
    renderPage()
    tap('Starta 0:20'); pass(21)
    expect(inHand()).toBe('Varv 1 av 3: Burpee')
    type('Reps', '12'); type('Vikt (kg)', '12'); tap('Spara')
    fireEvent.click(klar())
    tap('Hoppa över vilan', dock())
    tap('Starta 0:20'); pass(21)
    expect(writes.at(-1)).toEqual({ position: 0, setNumber: 2, input: { reps: null, weight_kg: 12, time_s: 20 } })
    expect(inHand()).toBe('Varv 2 av 3: Burpee')
    expect(field('Reps').value).toBe('')
    type('Reps', '9'); tap('Spara')
    fireEvent.click(klar())
    tap('Hoppa över vilan', dock())
    tap('Starta 0:20'); pass(21)
    fireEvent.click(roundRow(1)) // the number of the last round is left for later
    tap('Avsluta passet')
    expect(screen.getByTestId('finish-uncounted').textContent).toContain('ett set')
  })

  it('reps being typed when the rest runs out stay: the next set starts small, and Spara does not stop it', () => {
    session = sessionOf([{ name: 'Situps', sets: [maxReps(30), maxReps(30), maxReps(30)], rest_s: 15 }, { name: 'Row', sets: [kg(8, 40)] }])
    renderPage()
    tap('Starta 0:30'); pass(31)
    type('Reps', '21')
    pass(16)
    expect(dock().getAttribute('data-mode')).toBe('work')
    expect(field('Reps').value).toBe('21')
    tap('Spara')
    expect(writes.at(-1)).toMatchObject({ setNumber: 1, input: { reps: 21 } })
    expect(dock().getAttribute('data-mode')).toBe('work')
    pass(30)
    expect(writes.filter((w) => w.setNumber === 2)).toEqual([{ position: 0, setNumber: 2, input: { time_s: 30 } }])
  })

  it('… and the answer of the server arriving meanwhile does not empty the box', () => {
    session = sessionOf([{ name: 'Situps', sets: [maxReps(30), maxReps(30)], rest_s: 15 }])
    renderPage()
    tap('Starta 0:30'); pass(31)
    type('Reps', '21')
    act(() => setSession({ ...session, logs: session.logs.map((l) => ({ ...l, id: 'from-the-server' })) }))
    expect(field('Reps').value).toBe('21')
  })

  it('another exercise taken in hand during the rest: the clock does not start over it', () => {
    session = sessionOf([{ name: 'Plank', sets: [timed(45), timed(45)], rest_s: 30 }, { name: 'Squat', sets: [kg(5, 80)], rest_s: 60 }])
    renderPage()
    tap('Starta 0:45'); pass(46); minimise()
    openCardOf('Squat')
    pass(31)
    expect(clockNow()).toBeNull()
    expect(openName()).toBe('Squat')
    pass(60)
    expect(writes).toHaveLength(1)
  })

  it('the clock follows its set, not a place in the list: "Gör övningen senare", its Ångra or a new order from an AI does not make it log another exercise', () => {
    session = sessionOf([{ name: 'Squat', sets: [kg(5, 80), kg(5, 80)], rest_s: 60 }, { name: 'Plank', sets: [timed(30), timed(30)], rest_s: 20 }, { name: 'Side', sets: [timed(45), timed(45)], rest_s: 20 }])
    renderPage()
    menu('Gör övningen senare')
    expect(openName()).toBe('Plank')
    tap('Starta 0:30'); pass(3)
    tap('Ångra', toast())
    expect(clockLine()).toContain('Plank')
    pass(28)
    expect(writes).toEqual([{ position: 1, setNumber: 1, input: { time_s: 30 } }])
    // a stored clock from before the address was kept is not trusted
    cleanup()
    localStorage.setItem('fs.coach.clock.s1', JSON.stringify({ mode: 'work', step: 2, total: 30, startedAt: Date.now(), endsAt: Date.now() + 20_000, pausedLeft: null }))
    renderPage()
    expect(clockNow()).toBeNull()
  })

  // ── the finish ─────────────────────────────────────────────────────────────────────────

  const openFinish = () => menu('Avsluta passet')
  const finish = () => screen.getByTestId('complete-sheet')

  it('the finish sheet stops the clock: nothing is ticked behind it, closing it goes on where it was', () => {
    session = intervals()
    renderPage()
    tap('Starta 1:00'); pass(10)
    openFinish()
    pass(300)
    expect(writes).toEqual([])
    tap('Stäng', screen.getByRole('dialog', { name: 'Avsluta passet' }))
    expect(within(clockNow()!).getByRole('timer').textContent).toBe('0:50')
    expect(within(clockNow()!).getByText('Pausad')).toBeTruthy()
  })

  it('… and saving sends the set that was running, with the time done, before the session is finished', async () => {
    session = intervals()
    renderPage()
    tap('Starta 1:00'); pass(45)
    openFinish(); pass(60)
    tap('Spara och avsluta', finish())
    await act(async () => { await vi.advanceTimersByTimeAsync(10) })
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { time_s: 45 } }])
    expect(order).toEqual(['set 0:1', 'complete'])
  })

  it('what is written in the finish sheet survives a close, a failed save and "Fortsätt senare"', async () => {
    session = base()
    renderPage()
    openFinish()
    fireEvent.click(within(finish()).getByRole('radio', { name: '8' }))
    fireEvent.change(within(finish()).getByTestId('finish-description'), { target: { value: 'Tungt men bra' } })
    fireEvent.change(within(finish()).getByTestId('finish-notes'), { target: { value: 'Knät' } })
    tap('Stäng', screen.getByRole('dialog', { name: 'Avsluta passet' }))
    const kept = () => [within(finish()).getByRole('radio', { name: '8' }).getAttribute('aria-checked'), (within(finish()).getByTestId('finish-description') as HTMLTextAreaElement).value, (within(finish()).getByTestId('finish-notes') as HTMLTextAreaElement).value]
    openFinish()
    expect(kept()).toEqual(['true', 'Tungt men bra', 'Knät'])
    refuseComplete = true
    tap('Spara och avsluta', finish())
    await act(async () => { await vi.advanceTimersByTimeAsync(10) })
    // the sheet stays, says so, and holds the text
    expect(within(finish()).getByRole('alert').textContent).toBe('Något gick fel. Försök igen.')
    expect(kept()).toEqual(['true', 'Tungt men bra', 'Knät'])
    tap('Fortsätt senare', finish())
    cleanup()
    renderPage()
    openFinish()
    expect(kept()).toEqual(['true', 'Tungt men bra', 'Knät'])
    refuseComplete = false
    tap('Spara och avsluta', finish())
    await act(async () => { await vi.advanceTimersByTimeAsync(10) })
    expect(completed).toEqual([{ rpe_session: 8, athlete_notes: 'Knät', description: 'Tungt men bra' }])
    expect(Object.keys(localStorage).filter((k) => k.endsWith('.s1'))).toEqual([])
  })

  it('leaves for Idag with the assignment the session belonged to, so a finished program can say so; a correction or a free session does not', async () => {
    const save = async () => {
      renderPage()
      openFinish()
      tap('Spara och avsluta', finish())
      await act(async () => { await vi.advanceTimersByTimeAsync(10) })
      const state = screen.getByTestId('today').getAttribute('data-state')
      cleanup()
      return state
    }
    session = base()
    expect(await save()).toBe('{"finishedAssignmentId":"a1"}')
    session = { ...base(), corrects_session_id: 'orig' }
    expect(await save()).toBe('null')
    session = { ...base(), assignment_id: null }
    expect(await save()).toBe('null')
  })

  // ── coming back ────────────────────────────────────────────────────────────────────────

  const planks = () => sessionOf([{ name: 'Plank', sets: [timed(60), timed(60), timed(60)], rest_s: 30 }, { name: 'Squat', sets: [kg(5, 80)], rest_s: 60 }])
  const at = (iso: string) => vi.setSystemTime(new Date(iso))

  it('left in a rest and opened the next day: nothing starts or ticks behind the question, and the session keeps its day', async () => {
    session = { ...planks(), started_at: new Date().toISOString() }
    const page = renderPage()
    tap('Starta 1:00'); pass(65)
    page.unmount()
    session = { ...session, logs: session.logs.map((l) => ({ ...l, logged_at: '2026-12-22T18:01:00Z' })) }
    at('2026-12-23T17:00:00Z')
    renderPage()
    pass(200)
    expect(clockNow()).toBeNull()
    expect(writes).toHaveLength(1)
    tap(/Spara som klart \(22 dec/, screen.getByTestId('stale-sheet'))
    await act(async () => { await vi.advanceTimersByTimeAsync(10) })
    expect(order).toEqual(['set 0:1', 'complete'])
  })

  it.each([['running', false], ['paused', true]])('a set broken off and left %s for a day is not logged', (_name, paused) => {
    session = { ...planks(), started_at: new Date().toISOString() }
    const page = renderPage()
    tap('Starta 1:00'); pass(5)
    if (paused) tap('Pausa', screen.getByTestId('coach-screen'))
    page.unmount()
    at('2026-12-23T17:00:00Z')
    renderPage()
    pass(5)
    expect([writes, clockNow()]).toEqual([[], null])
    tap('Fortsätt träna nu')
    expect(within(screen.getByTestId('set-editor')).getByText('Set 1 av 3')).toBeTruthy()
  })

  it('a phone locked over the end of a set: the set is ticked, and the rest counts from when it ended', () => {
    session = planks()
    const page = renderPage()
    tap('Starta 1:00'); pass(5)
    page.unmount()
    act(() => { vi.advanceTimersByTime(65_000) }) // the set ended 10 s ago
    renderPage()
    pass(1)
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { time_s: 60 } }])
    expect(within(dock()).getByRole('timer').textContent).toBe('0:19')
  })

  it('… for five minutes: the set counts, the rest is long over, and the next set waits for a tap', () => {
    session = planks()
    const page = renderPage()
    tap('Starta 1:00'); pass(5)
    page.unmount()
    act(() => { vi.advanceTimersByTime(300_000) })
    renderPage()
    pass(100)
    expect(writes).toHaveLength(1)
    expect(clockNow()).toBeNull()
    expect(within(screen.getByTestId('set-editor')).getByText('Set 2 av 3')).toBeTruthy()
  })

  it('a tick that fails says so, also when the next one gets through', async () => {
    session = base()
    failing.add('0:1')
    renderPage()
    fireEvent.click(klar())
    fireEvent.click(cardOf('Planka').querySelector('button')!)
    tap('Klar utan klocka')
    await act(async () => { await vi.advanceTimersByTimeAsync(10) })
    expect(screen.getByRole('alert').textContent).toBe('Något gick fel. Försök igen.')
  })

  it('an exercise swapped half-way starts without the old one\'s kilos', () => {
    session = { ...squats(), logs: [done(0, 1, { reps: 5, weight_kg: 100 })] }
    renderPage()
    fireEvent.click(roundRow(2))
    expect(fieldOf('Front', 'Vikt (kg)').value).toBe('100')
    const row = session.snapshot.rows[0]
    act(() => setSession({ ...session, snapshot: { ...session.snapshot, rows: [{ ...row, exercise_id: 'ex9', exercise: { ...row.exercise, id: 'ex9', name: 'Goblet' }, swapped_from: row.exercise }, ...session.snapshot.rows.slice(1)] } }))
    expect(inHand()).toBe('Varv 2 av 2: Goblet + Back')
    expect(fieldOf('Goblet', 'Vikt (kg)').value).toBe('')
    expect(fieldOf('Back', 'Vikt (kg)').value).toBe('80')
  })
})

// ── an ordinary superset is one card, one tap per go (spec 2026-12-23 §A) ──

describe('SessionPage — the superset card', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    localStorage.clear()
    original = null; refreshFailed = false; writes.length = 0; completed.length = 0; order.length = 0; refuseComplete = false; failing.clear(); adjustments.length = 0; discarded.length = 0
    tapGuard.ms = 0
    vi.useFakeTimers({ now: new Date('2026-12-23T18:00:00Z') })
  })
  afterEach(() => { cleanup(); vi.useRealTimers() })

  /** 3 rounds of 3 front squats straight on to 3 back squats, 2 min rest; then bench. */
  const pair = (more: Partial<Record<'front' | 'back', Partial<RowSpec>>> = {}) => sessionOf([
    { name: 'Front', sets: [kg(3, 60), kg(3, 60), kg(3, 60)], rest_s: 0, group: 'A', ...more.front },
    { name: 'Back', sets: [kg(3, 80), kg(3, 80), kg(3, 80)], rest_s: 120, group: 'A', ...more.back },
    { name: 'Bench', sets: [kg(5, 50)], rest_s: 90 },
  ])
  const numbers = () => lines().map((l) => within(l).queryByTestId('exercise-numbers')?.textContent)
  const timer = () => within(dock()).getByRole('timer').textContent
  const then = () => screen.queryByTestId('go-then')?.textContent
  const editor = () => screen.getByTestId('set-editor')
  /** The coming round on the big clock: a line per exercise, "name|what it asks for". */
  const asks = () => [...screen.getByTestId('clock-round').children].map((p) => [...p.children].map((e) => e.textContent).join('|'))

  it('one card, one tap per go: both sets are ticked in order, the rest starts once, and round 2 is in hand', () => {
    session = pair()
    renderPage()
    expect(screen.getAllByTestId('superset-card')).toHaveLength(1)
    expect(screen.getAllByTestId('exercise-card')).toHaveLength(1) // bench
    expect(within(superset()).getByRole('button', { expanded: true, name: /Superset/ })).toBeTruthy()
    expect(inHand()).toBe('Varv 1 av 3: Front + Back')
    expect(numbers()).toEqual(['3 × 60 kg', '3 × 80 kg'])
    expect(within(editor()).getAllByTestId('straight-on').map((e) => e.textContent)).toEqual(['direkt till'])
    expect(then()).toBe('Sedan vila 2:00')
    fireEvent.click(klar())
    expect(writes).toEqual([
      { position: 0, setNumber: 1, input: { reps: 3, weight_kg: 60 } },
      { position: 1, setNumber: 1, input: { reps: 3, weight_kg: 80 } },
    ])
    expect(timer()).toBe('2:00')
    expect(within(dock()).getByText('Sedan: Varv 2 av 3 · Front + Back')).toBeTruthy()
    expect(inHand()).toBe('Varv 2 av 3: Front + Back')
    expect(roundRow(1).textContent).toBe('3 × 60 kg + 3 × 80 kg')
    // the big clock says the round, and what to put on the bar
    fireEvent.click(dock().querySelector('button')!)
    expect(screen.getByTestId('coach-screen').textContent).toContain('Varv 2 av 3')
    expect(asks()).toEqual(['Front|3 × 60 kg', 'Back|3 × 80 kg'])
    minimise()
    fireEvent.click(klar()); fireEvent.click(klar())
    expect(sent()).toEqual(['0:1', '1:1', '0:2', '1:2', '0:3', '1:3'])
    expect(superset().getAttribute('data-complete')).toBe('true')
    expect(openName()).toBe('Bench')
    expect(timer()).toBe('2:00')
    expect(clockLine()).toContain('Sedan: Bench')
  })

  it('a double tap on Klar ticks one round', () => {
    tapGuard.ms = 450
    session = pair()
    renderPage()
    fireEvent.click(klar()); fireEvent.click(klar())
    expect(sent()).toEqual(['0:1', '1:1'])
  })

  it('three exercises are one go too', () => {
    session = sessionOf([
      { name: 'Front', sets: [kg(3, 60), kg(3, 60)], rest_s: 0, group: 'A' },
      { name: 'Back', sets: [kg(3, 80), kg(3, 80)], rest_s: 0, group: 'A' },
      { name: 'Jump', sets: [{ reps: 5, load: { kind: 'bodyweight' as const } }, { reps: 5, load: { kind: 'bodyweight' as const } }], rest_s: 90, group: 'A' },
    ])
    renderPage()
    expect(inHand()).toBe('Varv 1 av 2: Front + Back + Jump')
    expect(numbers()).toEqual(['3 × 60 kg', '3 × 80 kg', '5 reps'])
    expect(within(editor()).getAllByTestId('straight-on')).toHaveLength(2)
    fireEvent.click(klar())
    expect(sent()).toEqual(['0:1', '1:1', '2:1'])
    expect(timer()).toBe('1:30')
  })

  it('a rest between the exercises: one tap per exercise, with the clock between them', () => {
    session = pair({ front: { rest_s: 30 } })
    renderPage()
    expect(inHand()).toBe('Varv 1 av 3: Front')
    expect(then()).toBe('Sedan vila 0:30')
    expect(screen.queryByTestId('straight-on')).toBeNull()
    expect(within(superset()).getByTestId('set-row').textContent).toContain('Back') // it waits under the go
    fireEvent.click(klar())
    expect(sent()).toEqual(['0:1'])
    expect(timer()).toBe('0:30')
    expect(within(dock()).getByText('Sedan: Back · 3 × 80 kg')).toBeTruthy()
    expect(inHand()).toBe('Varv 1 av 3: Back')
    fireEvent.click(klar())
    expect(sent()).toEqual(['0:1', '1:1'])
    expect(timer()).toBe('2:00')
    expect(within(dock()).getByText('Sedan: Varv 2 av 3 · Front')).toBeTruthy()
  })

  it('a different rest after each round, and between the exercises in one round only', () => {
    session = pair({ front: { sets: [kg(3, 60), { ...kg(3, 60), rest_s: 20 }, kg(3, 60)] }, back: { sets: [{ ...kg(3, 80), rest_s: 60 }, { ...kg(3, 80), rest_s: 180 }, kg(3, 80)] } })
    renderPage()
    fireEvent.click(klar())
    expect([sent().length, timer()]).toEqual([2, '1:00'])
    expect(inHand()).toBe('Varv 2 av 3: Front')
    fireEvent.click(klar())
    expect([sent().length, timer()]).toEqual([3, '0:20'])
    fireEvent.click(klar())
    expect([sent().length, timer()]).toEqual([4, '3:00'])
    expect(inHand()).toBe('Varv 3 av 3: Front + Back')
    fireEvent.click(klar())
    expect([sent().length, timer()]).toEqual([6, '2:00'])
  })

  it.each([
    ['the second has fewer', { back: { sets: [kg(3, 80), kg(3, 80)] } }, 'Front', ['0:1', '1:1', '0:2', '1:2', '0:3']],
    ['the first has fewer', { front: { sets: [kg(3, 60), kg(3, 60)] } }, 'Back', ['0:1', '1:1', '0:2', '1:2', '1:3']],
  ])('different numbers of sets: the last round holds only the exercise that has a set in it (%s)', (_name, more, only, ticked) => {
    session = pair(more)
    renderPage()
    expect(roundRow(3).textContent).toContain(`${only} 3 ×`)
    fireEvent.click(klar()); fireEvent.click(klar())
    expect(inHand()).toBe(`Varv 3 av 3: ${only}`)
    expect(within(dock()).getByText(`Sedan: Varv 3 av 3 · ${only}`)).toBeTruthy()
    fireEvent.click(klar())
    expect(sent()).toEqual(ticked)
    expect(timer()).toBe('2:00')
    expect(superset().getAttribute('data-complete')).toBe('true')
  })

  it('a timed exercise keeps its clock: the go stops before it, and two timed ones follow each other by themselves', () => {
    session = sessionOf([
      { name: 'Front', sets: [kg(3, 60), kg(3, 60)], rest_s: 0, group: 'A' },
      { name: 'Plank', sets: [timed(30), timed(30)], rest_s: 0, group: 'A' },
      { name: 'Side', sets: [timed(20), timed(20)], rest_s: 60, group: 'A' },
    ])
    renderPage()
    expect(inHand()).toBe('Varv 1 av 2: Front')
    expect(then()).toBe('Sedan direkt till Plank')
    fireEvent.click(klar())
    expect(sent()).toEqual(['0:1'])
    expect(clockNow()).toBeNull() // it waits for the person to get down on the floor
    expect(inHand()).toBe('Varv 1 av 2: Plank')
    tap('Starta 0:30'); pass(31)
    expect(sent()).toEqual(['0:1', '1:1'])
    expect(clockNow()?.getAttribute('data-mode')).toBe('work') // straight on to the next clock
    expect(clockLine()).toContain('Side')
    expect(clockLine()).toContain('Varv 1 av 2')
    pass(20)
    expect(writes.slice(1).map((w) => w.input)).toEqual([{ time_s: 30 }, { time_s: 20 }])
    expect(clockNow()?.getAttribute('data-mode')).toBe('rest')
    expect(clockLine()).toContain('Varv 2 av 2')
    pass(61)
    expect(clockNow()).toBeNull()
    expect(inHand()).toBe('Varv 2 av 2: Front')
  })

  it('kilos changed for one exercise are ticked with it and come along to the next round, for that exercise only', () => {
    session = pair()
    renderPage()
    fireEvent.change(fieldOf('Back', 'Vikt (kg)'), { target: { value: '85' } })
    // folded again, the line says it
    fireEvent.click(lineOf('Back').querySelector('button')!)
    expect(numbers()).toEqual(['3 × 60 kg', '3 × 85 kg'])
    fireEvent.click(klar())
    expect(writes.map((w) => w.input?.weight_kg)).toEqual([60, 85])
    expect(numbers()).toEqual(['3 × 60 kg', '3 × 85 kg'])
    fireEvent.click(klar())
    expect(writes.slice(2).map((w) => w.input?.weight_kg)).toEqual([60, 85])
    expect(numbers()).toEqual(['3 × 60 kg', '3 × 85 kg'])
  })

  it('what is typed is kept when the other exercise is skipped, and when the answer of the server arrives', () => {
    session = pair()
    renderPage()
    fireEvent.change(fieldOf('Back', 'Vikt (kg)'), { target: { value: '85' } })
    act(() => setSession({ ...session, logs: [...session.logs] }))
    unfold('Front')
    tap('Hoppa över i varvet', lineOf('Front'))
    expect(inHand()).toBe('Varv 1 av 3: Back')
    expect(fieldOf('Back', 'Vikt (kg)').value).toBe('85')
    fireEvent.click(klar())
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { skipped: true } }, { position: 1, setNumber: 1, input: { reps: 3, weight_kg: 85 } }])
    expect(timer()).toBe('2:00')
  })

  it('one exercise of a finished round is corrected or undone, the other stays as it is and no clock is touched', () => {
    session = pair()
    renderPage()
    fireEvent.click(klar()); pass(10)
    fireEvent.click(roundRow(1))
    expect(inHand()).toBe('Varv 1 av 3: Front')
    fireEvent.click(within(superset()).getAllByTestId('set-row').find((r) => r.textContent?.includes('Back'))!)
    expect(inHand()).toBe('Varv 1 av 3: Back')
    fireEvent.change(fieldOf('Back', 'Reps'), { target: { value: '2' } })
    tap('Spara', editor())
    expect(writes.slice(2)).toEqual([{ position: 1, setNumber: 1, input: { reps: 2, weight_kg: 80 } }])
    expect(timer()).toBe('1:50')
    expect(inHand()).toBe('Varv 2 av 3: Front + Back')
    // what was typed is saved: the numbers are the log's from now on, also when it is changed elsewhere
    act(() => setSession({ ...session, logs: session.logs.map((l) => (l.position === 1 ? { ...l, reps: 1 } : l)) }))
    fireEvent.click(roundRow(1))
    fireEvent.click(within(superset()).getAllByTestId('set-row').find((r) => r.textContent?.includes('Back'))!)
    expect(fieldOf('Back', 'Reps').value).toBe('1')
    fireEvent.click(roundRow(2))
    // undone: that one set is open again, and alone in its round
    fireEvent.click(roundRow(1))
    fireEvent.click(within(superset()).getAllByTestId('set-row').find((r) => r.textContent?.includes('Back'))!)
    tap('Ångra', editor())
    expect(writes.at(-1)).toEqual({ position: 1, setNumber: 1, input: null })
    expect(inHand()).toBe('Varv 1 av 3: Back')
    expect(timer()).toBe('1:50')
  })

  it('"Hoppa över" under the button skips the whole go, and does not rest after a round nobody did', () => {
    session = pair()
    renderPage()
    tap('Hoppa över', editor())
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { skipped: true } }, { position: 1, setNumber: 1, input: { skipped: true } }])
    expect(clockNow()).toBeNull()
    expect(inHand()).toBe('Varv 2 av 3: Front + Back')
    expect(within(roundRow(1)).getByText(/Hoppade över/)).toBeTruthy()
  })

  it('one exercise skipped for the rest of the session: the other goes on alone and rests as the round does; Ångra takes it back', () => {
    session = pair()
    renderPage()
    fireEvent.click(klar())
    unfold('Back')
    tap('Hoppa över övningen', lineOf('Back'))
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 1, block: false }])
    expect(within(toast()).getByText('Resten av Back hoppades över')).toBeTruthy()
    expect(timer()).toBe('2:00') // the rest goes on
    expect(inHand()).toBe('Varv 2 av 3: Front')
    expect(then()).toBe('Sedan vila 2:00')
    tap('Ångra', toast())
    expect(writes.slice(2)).toEqual([{ position: 1, setNumber: 2, input: null }, { position: 1, setNumber: 3, input: null }])
    expect(inHand()).toBe('Varv 2 av 3: Front + Back')
  })

  it('… skipped after the first one of a round with a rest between: the rest becomes the one after the round, from when the set was done', () => {
    session = pair({ front: { rest_s: 30 } })
    renderPage()
    fireEvent.click(klar()); pass(10)
    expect(timer()).toBe('0:20')
    unfold('Back')
    tap('Hoppa över övningen', lineOf('Back'))
    expect(timer()).toBe('1:50')
    expect(within(dock()).getByText('Sedan: Varv 2 av 3 · Front')).toBeTruthy()
  })

  it('… and its running clock is saved with the time done first', () => {
    session = sessionOf([
      { name: 'Plank', sets: [timed(60), timed(60)], rest_s: 0, group: 'A' },
      { name: 'Front', sets: [kg(3, 60), kg(3, 60)], rest_s: 45, group: 'A' },
    ])
    renderPage()
    tap('Starta 1:00'); pass(40); minimise()
    fireEvent.click(roundRow(2))
    unfold('Plank')
    tap('Hoppa över övningen', lineOf('Plank'))
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { time_s: 40 } }])
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: false }])
    expect(within(toast()).getByText('0:40 av 1:00 sparat · Resten av Plank hoppades över')).toBeTruthy()
    expect(clockNow()).toBeNull()
    expect(inHand()).toBe('Varv 1 av 2: Front')
  })

  it('"Hoppa över vilan" goes to the next round, and starts nothing by itself', () => {
    session = pair()
    renderPage()
    fireEvent.click(klar())
    tap('Hoppa över vilan', dock())
    expect(clockNow()).toBeNull()
    expect(inHand()).toBe('Varv 2 av 3: Front + Back')
    expect(sent()).toHaveLength(2)
  })

  it('"Nästa" says that it skips what is left of the superset, asks nothing, and can be undone', () => {
    session = pair()
    renderPage()
    fireEvent.click(klar())
    expect(screen.getByTestId('dock-next').getAttribute('aria-label')).toBe('Hoppa över resten av supersetet')
    fireEvent.click(screen.getByTestId('dock-next'))
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: true }])
    expect(openName()).toBe('Bench')
    expect(screen.getByTestId('player-next').textContent).toBe('Till avslutet')
    tap('Ångra', toast())
    expect(sent().slice(2)).toEqual(['0:2', '1:2', '0:3', '1:3'])
    expect(inHand()).toBe('Varv 2 av 3: Front + Back')
  })

  it('one exercise is swapped, or its technique opened, from its own line; the menu has no swap for the pair', () => {
    session = pair()
    renderPage()
    tap('Mer')
    expect(within(screen.getByTestId('session-menu')).queryByRole('button', { name: 'Byt övning' })).toBeNull()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Stäng' }))
    unfold('Back')
    tap('Teknik', lineOf('Back'))
    expect(within(screen.getByRole('dialog')).getByText('Djupt, kontrollerat.')).toBeTruthy()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Stäng' }))
    tap('Byt övning', lineOf('Back'))
    fireEvent.click(within(screen.getByTestId('swap-sheet')).getByRole('button', { name: 'Benpress' }))
    expect(adjustments).toEqual([{ kind: 'swap', position: 1, exerciseId: 'ex9' }])
  })

  it('a round added after the plan, and taken away again', () => {
    session = { ...pair(), logs: [1, 2, 3].flatMap((n) => [done(0, n, { reps: 3, weight_kg: 60 }), done(1, n, { reps: 3, weight_kg: 80 })]) }
    renderPage()
    fireEvent.click(superset().querySelector('button')!)
    tap('Lägg till varv', superset())
    expect(inHand()).toBe('Varv 4 av 4: Front + Back')
    tap('Hoppa över', editor())
    expect(writes).toEqual([])
    expect(within(superset()).queryAllByTestId('round-row').length).toBeLessThanOrEqual(3)
    fireEvent.click(superset().querySelector('button')!)
    tap('Lägg till varv', superset())
    fireEvent.click(klar())
    expect(writes).toEqual([{ position: 0, setNumber: 4, input: { reps: 3, weight_kg: 60 } }, { position: 1, setNumber: 4, input: { reps: 3, weight_kg: 80 } }])
    expect(timer()).toBe('2:00')
  })

  it('the big clock has a line for every exercise of the coming round: a long name gives way, never the numbers', () => {
    const words = 'så tungt du kan med bra teknik'
    session = sessionOf([
      { name: 'Bulgarian split squat med hantlar', sets: [kg(10, 22.5), kg(10, 22.5)], rest_s: 0, group: 'A' },
      { name: 'Enbens rumänska marklyft', sets: [kg(10, 27.5), kg(10, 27.5)], rest_s: 0, group: 'A' },
      { name: 'Hängande benlyft', sets: [1, 2].map(() => ({ reps: 12, load: { kind: 'free' as const, text: words } })), rest_s: 60, group: 'A' },
    ])
    renderPage()
    fireEvent.click(klar())
    fireEvent.click(dock().querySelector('button')!)
    expect(asks()).toEqual(['Bulgarian split squat med hantlar|10 × 22,5 kg', 'Enbens rumänska marklyft|10 × 27,5 kg', `Hängande benlyft|12 × ${words}`])
    const [first, , third] = [...screen.getByTestId('clock-round').children].map((p) => [...p.children].map((e) => e.className))
    expect(first).toEqual(['min-w-0 truncate', 'shrink-0'])
    expect(third).toEqual(['min-w-0 truncate', 'min-w-0 truncate']) // a load written as words must not push the page wide
  })

  it('the last round of the workout promises no rest — until something is left after it', () => {
    session = sessionOf([
      { name: 'Bench', sets: [kg(5, 50)], rest_s: 90 },
      { name: 'Front', sets: [kg(3, 60), kg(3, 60)], rest_s: 0, group: 'A' },
      { name: 'Back', sets: [kg(3, 80), kg(3, 80)], rest_s: 60, group: 'A' },
    ])
    session.logs = [done(0, 1)]
    renderPage()
    expect(then()).toBe('Sedan vila 1:00')
    fireEvent.click(klar())
    expect(inHand()).toBe('Varv 2 av 2: Front + Back')
    expect(then()).toBeUndefined()
    tap('Lägg till varv', superset())
    expect(inHand()).toBe('Varv 2 av 3: Front + Back')
    expect(then()).toBe('Sedan vila 1:00')
    fireEvent.click(klar())
    expect(timer()).toBe('1:00')
    expect(then()).toBeUndefined()
    fireEvent.click(klar())
    expect(screen.getByTestId('complete-sheet')).toBeTruthy()
    expect(clockNow()).toBeNull()
    // the same last round with an exercise from before it left to do
    cleanup(); localStorage.clear()
    session = { ...session, logs: [done(1, 1), done(2, 1)] }
    renderPage()
    fireEvent.click(superset().querySelector('button')!)
    expect(then()).toBe('Sedan vila 1:00')
  })

  it('… nor does an added last set of an ordinary exercise', () => {
    session = sessionOf([{ name: 'Bench', sets: [kg(5, 50)], rest_s: 90 }])
    session.logs = [done(0, 1)]
    renderPage()
    fireEvent.click(screen.getByTestId('exercise-card').querySelector('button')!)
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till set' }))
    expect(screen.getByTestId('set-editor').textContent).not.toContain('Sedan vila')
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till set' }))
    expect(screen.getByTestId('set-editor').textContent).toContain('Sedan vila 1:30')
  })

  it('an uneven superset that ends the workout rests before the added rounds too', () => {
    session = sessionOf([
      { name: 'Front', sets: [kg(3, 60), kg(3, 60), kg(3, 60)], rest_s: 0, group: 'A' },
      { name: 'Back', sets: [kg(3, 80), kg(3, 80)], rest_s: 120, group: 'A' },
    ])
    renderPage()
    fireEvent.click(klar()); fireEvent.click(klar())
    tap('Lägg till varv', superset()); tap('Lägg till varv', superset())
    expect(inHand()).toBe('Varv 3 av 5: Front')
    expect(then()).toBe('Sedan vila 2:00')
    fireEvent.click(klar())
    expect(timer()).toBe('2:00')
    expect(inHand()).toBe('Varv 4 av 5: Front + Back')
    pass(10)
    fireEvent.click(klar())
    expect(timer()).toBe('2:00')
  })

  it('kilos nobody has given are asked for: that line is open from the start, the other is not', () => {
    session = pair({ back: { sets: Array.from({ length: 3 }, () => ({ reps: 3, load: { kind: 'percent_rm' as const, value: 80 } })) } })
    renderPage()
    expect(lineOf('Back').getAttribute('data-unfolded')).toBe('true')
    expect(lineOf('Front').getAttribute('data-unfolded')).toBe('false')
    expect(lineOf('Back').textContent).toContain('3 × 80 % av 1RM')
  })

  it('reloaded in the middle of a round, and a session from before the card: what is logged stays, the rest of the round is in hand', () => {
    session = { ...pair(), logs: [done(0, 1, { reps: 3, weight_kg: 62.5 })] } // the old player ticked one at a time
    const page = renderPage()
    expect(inHand()).toBe('Varv 1 av 3: Back')
    expect(within(superset()).getAllByTestId('set-row')[0].textContent).toContain('3 × 62,5 kg')
    fireEvent.click(klar()); pass(30)
    page.unmount()
    renderPage()
    expect(timer()).toBe('1:30')
    expect(inHand()).toBe('Varv 2 av 3: Front + Back')
    expect(numbers()).toEqual(['3 × 62,5 kg', '3 × 80 kg'])
  })

  it('a tick that fails says so, and the other one of the same tap is kept', async () => {
    vi.useRealTimers()
    session = pair()
    failing.add('0:1')
    renderPage()
    fireEvent.click(klar())
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    expect(sent()).toEqual(['1:1'])
  })

  it('"Förra gången" is the same row last time, when the exercise is in the workout twice', () => {
    session = pair()
    const last = (weight_kg: number) => [{ set_number: 1, outcome: 'done' as const, reps: 3, weight_kg, time_s: null, distance_m: null, calories: null }]
    session.previous = { ex2: { date: '2026-11-23T10:00:00Z', sets: [...last(77.5), ...last(40)], by_row: { 1: last(77.5), 5: last(40) } } } as unknown as Session['previous']
    renderPage()
    expect(screen.queryByTestId('previous-line')).toBeNull() // folded
    unfold('Back')
    expect(within(lineOf('Back')).getByTestId('previous-line').textContent).toContain('3 × 77,5 kg')
    expect(within(lineOf('Back')).getByTestId('previous-line').textContent).not.toContain('40 kg')
  })

  it('done out of order: a superset begun later is finished before the page goes on', () => {
    session = sessionOf([
      { name: 'Bench', sets: [kg(5, 50)], rest_s: 90 },
      { name: 'Front', sets: [kg(3, 60), kg(3, 60)], rest_s: 0, group: 'A' },
      { name: 'Back', sets: [kg(3, 80), kg(3, 80)], rest_s: 120, group: 'A' },
    ])
    renderPage()
    fireEvent.click(superset().querySelector('button')!)
    fireEvent.click(klar())
    expect(inHand()).toBe('Varv 2 av 2: Front + Back')
    fireEvent.click(klar())
    expect(openName()).toBe('Bench')
  })
})

describe('SessionPage — start the session over', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    localStorage.clear()
    session = base(); original = null; refreshFailed = false; writes.length = 0; completed.length = 0; adjustments.length = 0; discarded.length = 0; restarted.length = 0; refuseRestart = false; slowLine = null
    tapGuard.ms = 0
  })
  afterEach(() => { cleanup(); vi.useRealTimers(); onlineManager.setOnline(true); slowLine = null })
  const sheet = () => screen.getByTestId('restart-sheet')

  it('the menu asks one question, then the same workout is there from the start: a new session in the same place, nothing left of the old one on the phone', async () => {
    const Where = () => <p data-testid="where">{useLocation().pathname}</p>
    render(
      <MemoryRouter initialEntries={['/o/o1/train', '/o/o1/train/session/s1']} initialIndex={1}>
        <Where />
        <Routes>
          <Route path="/o/o1/train/session/:sessionId" element={<SessionPage />} />
          <Route path="/o/o1/train" element={<Today />} />
        </Routes>
      </MemoryRouter>,
    )
    tap('Lägg till set')
    fireEvent.click(klar())
    expect(screen.getByTestId('coach-dock')).toBeTruthy()
    expect(Object.keys(localStorage).filter((k) => k.includes('s1')).length).toBeGreaterThan(0)
    tap('Mer')
    const items = within(screen.getByTestId('session-menu')).getAllByRole('button').map((b) => b.textContent)
    expect(items.indexOf('Starta om passet')).toBe(items.indexOf('Avsluta passet') - 1)
    tap('Starta om passet', screen.getByTestId('session-menu'))
    expect(within(sheet()).getByText('Allt du har loggat i passet tas bort och klockan börjar om.')).toBeTruthy()
    // no: everything is as it was
    tap('Avbryt', sheet())
    expect(restarted).toEqual([])
    expect(screen.getByTestId('coach-dock')).toBeTruthy()
    menu('Starta om passet')
    tap('Starta om', sheet())
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/o/o1/train/session/s2'))
    expect(restarted).toEqual(['s1'])
    expect(discarded).toEqual([])
    expect(screen.queryByTestId('coach-dock')).toBeNull()
    expect(screen.queryByTestId('restart-sheet')).toBeNull()
    expect(within(screen.getByTestId('set-editor')).getByText('Set 1 av 2')).toBeTruthy() // no added set either
    expect(Object.keys(localStorage).filter((k) => k.includes('s1'))).toEqual([])
  })

  it('refused (bad signal): says so, and the session is untouched', async () => {
    refuseRestart = true
    renderPage()
    fireEvent.click(klar())
    menu('Starta om passet')
    tap('Starta om', sheet())
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    expect(screen.queryByTestId('restart-sheet')).toBeNull()
    expect(within(screen.getByTestId('set-editor')).getByText('Set 2 av 2')).toBeTruthy()
    expect(screen.getByTestId('coach-dock')).toBeTruthy()
  })

  it('without signal nothing is thrown away, now or later: it says so at once, and the rest goes on', async () => {
    renderPage()
    fireEvent.click(klar())
    onlineManager.setOnline(false)
    menu('Starta om passet')
    tap('Starta om', sheet())
    expect(screen.getByRole('alert').textContent).toBe('Ingen anslutning — försök igen.')
    expect(screen.queryByTestId('restart-sheet')).toBeNull()
    expect(within(screen.getByTestId('coach-dock')).queryByText('Pausad')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Avsluta passet' }))
    tap('Släng passet', screen.getByTestId('complete-sheet'))
    tap('Släng', screen.getByTestId('discard-confirm'))
    expect(screen.queryByTestId('complete-sheet')).toBeNull()
    expect(screen.getByRole('alert').textContent).toBe('Ingen anslutning — försök igen.')
    onlineManager.setOnline(true)
    await act(async () => { await Promise.resolve() })
    expect([restarted, discarded]).toEqual([[], []])
  })

  it('"Avbryt" while the last ticks are still being sent takes it back, without an error', async () => {
    let through = () => {}
    slowLine = new Promise((r) => { through = r })
    renderPage()
    fireEvent.click(klar())
    menu('Starta om passet')
    tap('Starta om', sheet())
    tap('Avbryt', sheet())
    fireEvent.click(screen.getByRole('button', { name: 'Avsluta passet' }))
    await act(async () => { through(); await slowLine })
    expect(restarted).toEqual([])
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByTestId('complete-sheet')).toBeTruthy() // what was opened since stays
    // the same for "Släng passet", whichever way the person goes on
    for (const back of [() => tap('Avbryt', screen.getByTestId('discard-confirm')), () => tap('Stäng', screen.getAllByRole('dialog').at(-1))]) {
      slowLine = new Promise((r) => { through = r })
      if (!screen.queryByTestId('complete-sheet')) fireEvent.click(screen.getByRole('button', { name: 'Avsluta passet' }))
      tap('Släng passet', screen.getByTestId('complete-sheet'))
      tap('Släng', screen.getByTestId('discard-confirm'))
      back()
      await act(async () => { through(); await slowLine })
      expect(discarded).toEqual([])
      expect(screen.queryByRole('alert')).toBeNull()
    }
    // a restart taken back is not sent because "Släng" is said yes to while it still waits
    slowLine = new Promise((r) => { through = r })
    menu('Starta om passet')
    tap('Starta om', sheet())
    tap('Avbryt', sheet())
    if (!screen.queryByTestId('complete-sheet')) fireEvent.click(screen.getByRole('button', { name: 'Avsluta passet' }))
    tap('Släng passet', screen.getByTestId('complete-sheet'))
    tap('Släng', screen.getByTestId('discard-confirm'))
    await act(async () => { through(); await slowLine })
    expect([restarted, discarded]).toEqual([[], ['s1']])
    // the page left while it waits: nothing happens behind the person's back
    cleanup()
    slowLine = new Promise((r) => { through = r })
    const left = renderPage()
    menu('Starta om passet')
    tap('Starta om', sheet())
    left.unmount()
    await act(async () => { through(); await slowLine })
    expect(restarted).toEqual([])
    renderPage()
    // a real one after it goes through
    slowLine = null
    menu('Starta om passet')
    tap('Starta om', sheet())
    await waitFor(() => expect(restarted).toEqual(['s1']))
  })

  it('a correction has nothing to start over', () => {
    session = { ...base(), corrects_session_id: 'orig' }
    renderPage()
    tap('Mer')
    expect(within(screen.getByTestId('session-menu')).queryByRole('button', { name: 'Starta om passet' })).toBeNull()
    expect(within(screen.getByTestId('session-menu')).getByRole('button', { name: 'Avsluta passet' })).toBeTruthy()
  })
})
