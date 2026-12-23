import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../../../locales'
import type { BlockResult, CoachBlock, CoachPhase, CoachStep, Session, SnapshotRow } from '@/hooks/useSessions'
import type { Prescription, SetTarget, WorkoutBlock } from '@/hooks/useWorkouts'

// A store standing in for the query cache, like SessionPage.test.tsx: the mocked writes change it.
let session: Session
const listeners = new Set<() => void>()
const setSession = (next: Session) => { session = next; listeners.forEach((l) => l()) }
const results: Array<{ group: string; positions: number[]; input: BlockResult | null }> = []
const adjustments: unknown[] = []
const completed: unknown[] = []
/** The next result write is refused, as the server does with numbers that cannot be right. */
let refuse = false

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Mitt utrymme' }, role: 'owner' }) }))
vi.mock('@/hooks/useFavorites', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useFavorites')>()),
  useMyFavorites: () => ({ data: [], isLoading: false, isError: false }), useToggleFavorite: () => ({ isPending: false, mutateAsync: async () => ({ favorite: true }) }),
}))
vi.mock('@/hooks/useSessions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useSessions')>()),
  useSession: () => {
    const current = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => session)
    return { data: current, isLoading: false, isError: false, isSuccess: true }
  },
  useLogSet: () => ({
    isPending: false,
    mutateAsync: async (p: { position: number; setNumber: number; input: unknown }) => {
      const others = session.logs.filter((l) => !(l.position === p.position && l.set_number === p.setNumber))
      setSession({ ...session, logs: p.input === null ? others : [...others, { id: `l${p.position}${p.setNumber}`, exercise_id: 'x', workout_exercise_id: null, position: p.position, set_number: p.setNumber, outcome: 'done', reps: 5, weight_kg: null, time_s: null, distance_m: null, rpe: null, rir: null, adjustment_note: null, prescribed: null, logged_at: '' }] })
    },
  }),
  useBlockResult: () => ({
    isPending: false,
    mutate: (p: { group: string; positions: number[]; input: BlockResult | null }, opts?: { onSuccess?: () => void; onError?: () => void }) => {
      results.push(p)
      if (refuse) { setTimeout(() => opts?.onError?.(), 300); return } // the answer comes after the player has moved on
      const { [p.group]: _old, ...others } = session.block_results ?? {}
      setSession({ ...session, block_results: p.input ? { ...others, [p.group]: p.input } : others })
      opts?.onSuccess?.()
    },
  }),
  useAdjustSession: () => ({
    isPending: false,
    mutateAsync: async (p: { kind: string; position: number }) => {
      adjustments.push(p)
      if (p.kind !== 'skip-rest') return
      const block = session.coach.blocks!.find((b) => b.positions.includes(p.position))!
      setSession({ ...session, logs: [...session.logs, ...block.steps.map((i) => session.coach.steps[i]).map((st) => ({ id: `s${st.index}`, exercise_id: st.exercise.id, workout_exercise_id: null, position: st.position, set_number: st.set_number, outcome: 'skipped' as const, reps: null, weight_kg: null, time_s: null, distance_m: null, rpe: null, rir: null, adjustment_note: null, prescribed: null, logged_at: '' }))] })
    },
  }),
  useCompleteSession: () => ({ isPending: false, mutateAsync: async (p: unknown) => { completed.push(p); return session } }),
  useDiscardSession: () => ({ isPending: false, mutateAsync: async () => ({ id: 's1', deleted: true }) }),
  useRestartSession: () => ({ isPending: false, mutateAsync: async () => { throw new Error('not in this file') } }),
  useAddSessionMedia: () => ({ isPending: false, mutateAsync: async () => ({ id: 'm1' }) }),
  useRemoveSessionMedia: () => ({ isPending: false, mutateAsync: async () => undefined }),
}))
vi.mock('@/hooks/useExercises', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useExercises')>()),
  useExercise: () => ({ data: { id: 'ex1', description: 'Hoppa mjukt.', video_url: null, media: { image: null, video: null } }, isLoading: false }),
  useExerciseMediaUrls: () => ({ data: undefined }),
}))

import { SessionPage } from './SessionPage'
import { tapGuard } from './coach/tapGuard'
import { setVariant } from '@/lib/variant'

const reps = (n: number, more: Partial<SetTarget> = {}): SetTarget => ({ reps: n, load: { kind: 'bodyweight' }, ...more })
const row = (position: number, name: string, prescription: Prescription, group: string | null = 'A', load_type = 'bodyweight'): SnapshotRow =>
  ({ position, workout_exercise_id: `we${position}`, exercise_id: `ex${position}`, exercise: { id: `ex${position}`, name, load_type, movement_pattern: 'other' }, superset_group: group, prescription })

/** The steps and blocks the server would script (server/coach/script.ts), for the shapes used here. */
function scripted(rows: SnapshotRow[], format: WorkoutBlock): Session {
  const steps: CoachStep[] = []
  const blocks: CoachBlock[] = []
  const add = (r: SnapshotRow, n: number, round: number | null, rest: number | null) => {
    steps.push({ index: steps.length, position: r.position, set_number: n, set_count: r.prescription.sets.length, group: r.superset_group, round, exercise: { id: r.exercise_id, name: r.exercise.name }, set: r.prescription.sets[n - 1], work_s: null, rest_after_s: rest, guide: null })
    return steps.length - 1
  }
  for (const r of rows.filter((x) => !x.superset_group)) {
    blocks.push({ index: blocks.length, group: null, positions: [r.position], steps: r.prescription.sets.map((_, i) => add(r, i + 1, null, r.prescription.rest_s ?? null)), format: null, rounds: null, phases: [], clock_s: null })
  }
  const wod = rows.filter((r) => r.superset_group)
  const rounds = Math.max(...wod.map((r) => r.prescription.sets.length))
  const perRound = Array.from({ length: rounds }, (_, i) => wod.filter((r) => r.prescription.sets.length > i).map((r) => add(r, i + 1, i + 1, 0)))
  const phases: CoachPhase[] = format.format === 'amrap'
    ? [{ kind: 'work', seconds: format.duration_s!, round: 1, steps: perRound.flat() }]
    : perRound.map((s, i) => ({ kind: 'work', seconds: format.format === 'emom' ? format.every_s! : null, round: i + 1, steps: s }))
  blocks.push({ index: blocks.length, group: 'A', positions: wod.map((r) => r.position), steps: perRound.flat(), format, rounds: format.format === 'amrap' ? null : rounds, phases, clock_s: null })
  const workout = { id: 'w1', name: 'Pass A', slug: 'pass-a', description: null, est_duration_min: null }
  return {
    id: 's1', org_id: 'o1', athlete_user_id: 'u1', assignment_id: null, program_day_id: null, plan_item_id: null, workout_id: 'w1', status: 'in_progress', started_at: new Date().toISOString(), completed_at: null,
    athlete_notes: null, rpe_session: null, corrects_session_id: null, is_test: false, workout, day: null, program: null,
    summary: { rows_total: rows.length, rows_logged: 0, done: 0, adjusted: 0, skipped: 0 }, athlete: { user_id: 'u1', display_name: 'Alva' }, created_at: '', updated_at: '',
    snapshot: { workout, rows, blocks: { A: format }, day: null, program: null, abilities: null },
    logs: [], block_results: {}, progress: [], previous: {}, workout_cover_url: null, post: null, media: [],
    coach: { blocks, steps, totals: { steps: steps.length, timed_steps: 0, work_s: 0, rest_s: 0, estimated_s: 600 }, warnings: [] },
  }
}

const race = () => scripted([
  row(0, 'Boxhopp', { sets: [reps(15), reps(15)] }),
  row(1, 'Bänkpress', { sets: [reps(10, { load: { kind: 'kg', value: 60 }, women: { kg: 42.5 } }), reps(10, { load: { kind: 'kg', value: 60 }, women: { kg: 42.5 } })] }, 'A', 'weight'),
], { format: 'for_time', time_cap_s: 1200, goal: 'under 10 min' })
const amrap = () => scripted([row(0, 'Armhävning', { sets: [reps(10)] }), row(1, 'Löpning', { sets: [{ distance_m: 200, load: { kind: 'free' } }] })], { format: 'amrap', duration_s: 300 })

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
const pass = (seconds: number) => act(() => { vi.advanceTimersByTime(seconds * 1000) })
const tap = (name: string | RegExp, inside: HTMLElement = document.body) => fireEvent.click(within(inside).getByRole('button', { name }))
const go = () => { tap('Starta klockan'); tap('Starta nu') }
const box = (name: string | RegExp) => within(screen.getByTestId('wod-result')).getByRole('textbox', { name }) as HTMLInputElement

describe('SessionPage — a block with one clock around it', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    vi.useFakeTimers({ now: new Date('2026-12-23T10:00:00Z') })
    localStorage.clear()
    setVariant(null)
    results.length = 0; adjustments.length = 0; completed.length = 0; refuse = false
    tapGuard.ms = 0
  })
  afterEach(() => { cleanup(); vi.useRealTimers() })

  it('is one card written like a whiteboard, with one button and no sets to tick', () => {
    session = race()
    renderPage()
    expect(screen.queryByTestId('exercise-card')).toBeNull()
    const card = screen.getByTestId('wod-card')
    expect(within(card).getByText('På tid')).toBeTruthy()
    expect(within(card).getByText('2 varv · tidstak 20 min')).toBeTruthy()
    expect(within(card).getAllByTestId('block-line').map((l) => l.textContent)).toEqual(['15 Boxhopp', '10 Bänkpress · 60/42,5 kg'])
    expect(within(card).getByText('Mål: under 10 min')).toBeTruthy()
    expect(screen.getByText(/0 av 1 set/)).toBeTruthy()
  })

  it('the easier versions stand under the button, and kilos are never asked for a set written as bodyweight', () => {
    session = scripted([row(0, 'Armhävning', { sets: [reps(10)] }, 'A', 'weight')], { format: 'amrap', duration_s: 300, versions: [{ level: 'scaled', text: 'Mot en låda.' }] })
    renderPage()
    const start = screen.getByTestId('wod-start')
    expect(start.compareDocumentPosition(screen.getByText('Mot en låda.')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    tap('Skriv resultatet utan klocka')
    expect(within(screen.getByTestId('wod-result')).queryByRole('textbox', { name: /kg/ })).toBeNull()
  })

  it('for time: counts in, counts up, one tap per round — the last one stops the clock and the time is already filled in', () => {
    session = race()
    renderPage()
    tap('Starta klockan')
    expect(screen.getByTestId('wod-stage').textContent).toBe('Gör dig redo')
    expect(screen.getByTestId('wod-time').textContent).toBe('0:10')
    pass(10.1)
    expect(screen.getByTestId('wod-stage').textContent).toBe('På tid')
    pass(95)
    expect(screen.getByTestId('wod-time').textContent).toBe('1:35')
    expect(screen.getByTestId('wod-where').textContent).toBe('Varv 1 av 2')
    tap('Varv klart')
    expect(screen.getByTestId('wod-where').textContent).toBe('Varv 2 av 2')
    pass(100)
    tap('Klar', screen.getByTestId('wod-screen'))
    expect(screen.queryByTestId('wod-screen')).toBeNull()
    expect([box('Minuter').value, box('Sekunder').value]).toEqual(['3', '15'])
    tap('Dam', screen.getByTestId('wod-result'))
    expect(box('Bänkpress, kg').value).toBe('42,5')
    tap('Spara resultatet')
    expect(results).toEqual([{ group: 'A', positions: [0, 1], input: { time_s: 195, splits_s: [95, 100], variant: 'women' } }])
    // the only block of the session: the finish comes up with the score on it
    expect(within(screen.getByTestId('finish-results')).getByText('3:15')).toBeTruthy()
    expect(localStorage.getItem('fs.coach.wod.s1')).toBeNull()
  })

  it('the clock says everything the set asks for: the kilos, how hard, the tempo', () => {
    session = scripted([row(0, 'Marklyft', { sets: [reps(5, { load: { kind: 'kg', value: 100 }, rpe: 8 })], tempo: '3-1-1' }, 'A', 'weight'), row(1, 'Boxhopp', { sets: [reps(15)] })], { format: 'amrap', duration_s: 300 })
    renderPage()
    go()
    const moves = screen.getByTestId('wod-moves').textContent
    expect(moves).toContain('5 Marklyft · 100 kg · RPE 8 · tempo 3-1-1')
    expect(moves).toContain('15 Boxhopp')
  })

  it('the time cap stops it: "hann inte klart" with the rounds done, and the reps into the next are asked for', () => {
    session = race()
    renderPage()
    go()
    pass(300)
    tap('Varv klart')
    pass(901)
    const sheet = screen.getByTestId('wod-result')
    expect((within(sheet).getByRole('checkbox', { name: 'Jag hann inte klart' }) as HTMLInputElement).checked).toBe(true)
    expect(box('Hela varv').value).toBe('1')
    fireEvent.change(box('Reps in i nästa varv'), { target: { value: '18' } })
    tap('Spara resultatet')
    expect(results[0].input).toEqual({ time_s: 1200, capped: true, rounds: 1, reps: 18 })
    expect(screen.getByTestId('wod-score').textContent).toBe('Hann inte klart · 1 varv + 18 reps')
  })

  it('AMRAP: counts down, a tap per round (one can be undone), ends by itself and asks only for the extra reps', () => {
    session = amrap()
    renderPage()
    go()
    pass(60)
    expect(screen.getByTestId('wod-time').textContent).toBe('4:00')
    for (let i = 0; i < 4; i++) { tap('Varv klart'); pass(10) }
    tap('Ångra varvet')
    expect(screen.getByTestId('wod-where').textContent).toBe('3 varv')
    pass(201)
    expect(box('Hela varv').value).toBe('3')
    fireEvent.change(box('Reps in i nästa varv'), { target: { value: '7' } })
    tap('Spara resultatet')
    expect(results[0].input).toMatchObject({ rounds: 3, reps: 7 })
    expect(screen.getByTestId('wod-score').textContent).toBe('3 varv + 7 reps')
  })

  it('EMOM: turns by itself every minute, needs no tap, and is done when the time is', () => {
    session = scripted([row(0, 'Kast', { sets: [reps(3), reps(3), reps(3)] })], { format: 'emom', every_s: 60 })
    renderPage()
    expect(screen.getByText('EMOM 3 min')).toBeTruthy()
    go()
    expect(screen.queryByTestId('wod-round-done')).toBeNull()
    pass(70)
    expect([screen.getByTestId('wod-time').textContent, screen.getByTestId('wod-where').textContent]).toEqual(['0:50', 'Varv 2 av 3'])
    pass(111)
    expect(box('Varv du klarade').value).toBe('3')
    tap('Spara resultatet')
    expect(results[0].input).toEqual({ rounds: 3 })
    expect(screen.getByTestId('wod-score').textContent).toBe('Klarade alla 3 varv')
  })

  it('never stuck: pause, go on, end early, close the sheet, continue the clock, start over — the time is never lost', () => {
    session = race()
    const page = renderPage()
    go()
    pass(30)
    tap('Pausa')
    pass(500)
    expect(screen.getByTestId('wod-time').textContent).toBe('0:30')
    tap('Fortsätt')
    pass(10)
    // the phone reloads the page: the clock is where it should be
    page.unmount()
    pass(20)
    renderPage()
    expect(screen.getByTestId('wod-time').textContent).toBe('1:00')
    tap('Visa passet')
    expect(screen.queryByTestId('wod-screen')).toBeNull()
    expect(within(screen.getByTestId('wod-dock')).getByRole('timer').textContent).toBe('1:00')
    fireEvent.click(screen.getByTestId('wod-dock-finish'))
    tap('Stäng', screen.getAllByRole('dialog')[0])
    tap('Fortsätt klockan')
    expect(screen.getByTestId('wod-time').textContent).toBe('1:00')
    pass(5)
    tap('Avsluta klockan')
    expect(box('Minuter').value + box('Sekunder').value).toBe('105')
  })

  it('"Hoppa över utan resultat" skips the block with an undo, and a refused result keeps the time to try again', () => {
    session = race()
    renderPage()
    go()
    pass(65)
    tap('Avsluta klockan')
    refuse = true
    tap('Spara resultatet')
    pass(1)
    expect(screen.getByRole('alert').textContent).toMatch(/gick inte att spara/)
    refuse = false
    expect(screen.queryByTestId('complete-sheet')).toBeNull()
    expect(screen.getByTestId('wod-card').getAttribute('data-open')).toBe('true')
    tap(/Skriv in resultatet · 1:05/)
    tap('Hoppa över utan resultat')
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: true }])
    expect(within(screen.getByTestId('player-toast')).getByRole('button', { name: 'Ångra' })).toBeTruthy()
  })

  it('without the clock: the result is typed in, and can be changed and taken away afterwards', () => {
    session = race()
    renderPage()
    tap('Skriv resultatet utan klocka')
    tap('Spara resultatet')
    expect(screen.getByText('Skriv din tid.')).toBeTruthy()
    fireEvent.change(box('Minuter'), { target: { value: '8' } })
    fireEvent.change(box('Sekunder'), { target: { value: '5' } })
    fireEvent.change(box('Bänkpress, kg'), { target: { value: '50' } })
    tap('Spara resultatet')
    expect(results[0].input).toEqual({ time_s: 485, weights: { 1: 50 } })
    tap('Stäng', screen.getByRole('dialog', { name: i18n.t('sessions:player.end') }))
    fireEvent.click(within(screen.getByTestId('wod-card')).getAllByRole('button')[0])
    tap('Ändra resultatet')
    expect(box('Bänkpress, kg').value).toBe('50')
    tap('Stäng', screen.getByRole('dialog', { name: 'Ditt resultat' }))
    tap('Ta bort')
    expect(results.at(-1)!.input).toBeNull()
    expect(screen.getByTestId('wod-start')).toBeTruthy()
  })

  it('strength first: the rest before the block says what comes, and its first set never starts by itself', () => {
    session = scripted([row(0, 'Knäböj', { sets: [reps(5)], rest_s: 120 }, null), row(1, 'Armhävning', { sets: [reps(10)] })], { format: 'amrap', duration_s: 720 })
    renderPage()
    expect(screen.getByText(/0 av 2 set/)).toBeTruthy()
    tap('Klar', screen.getByTestId('set-editor'))
    expect(within(screen.getByTestId('coach-dock')).getByText('Sedan: AMRAP 12 min')).toBeTruthy()
    pass(121)
    expect(screen.queryByTestId('wod-screen')).toBeNull()
    expect(screen.getByTestId('wod-card').getAttribute('data-open')).toBe('true')
  })

  it('"max kcal": the score is the calories, asked for in one box', () => {
    session = scripted([row(0, 'Rodd', { sets: [{ max: 'calories', load: { kind: 'free' } }] })], { format: 'amrap', duration_s: 180 })
    renderPage()
    expect(screen.getByTestId('block-line').textContent).toBe('max kcal Rodd')
    go()
    pass(181)
    tap('Spara resultatet')
    expect(screen.getByText('Skriv hur många det blev.')).toBeTruthy()
    fireEvent.change(box('Rodd, kcal'), { target: { value: '54' } })
    tap('Spara resultatet')
    expect(results[0].input).toEqual({ amounts: { 0: 54 } })
    expect(screen.getByTestId('wod-score').textContent).toBe('54 kcal')
  })

  it('windows with a finisher ("400 m run, then max kcal", three times): only the calories are asked for and sent, however many rounds were tapped', () => {
    session = scripted([row(0, 'Löpning', { sets: [{ distance_m: 400, load: { kind: 'free' } }] }), row(1, 'Rodd', { once: 'end', sets: [{ max: 'calories', load: { kind: 'free' } }] })], { format: 'amrap', duration_s: 180, windows: 3, rest_s: 60 })
    const block = session.coach.blocks!.at(-1)!
    // the finisher makes the server count the rounds of one window: one
    block.rounds = 1
    block.phases = [1, 2, 3].flatMap((round): CoachPhase[] => [{ kind: 'work', seconds: 180, round, steps: block.steps }, ...(round < 3 ? [{ kind: 'rest' as const, seconds: 60, round, steps: [] }] : [])])
    renderPage()
    go()
    pass(100)
    tap('Varv klart')
    pass(700)
    const boxes = within(screen.getByTestId('wod-result')).getAllByRole('textbox') as HTMLInputElement[]
    expect(boxes.map((b) => b.getAttribute('aria-label'))).toEqual(['Rodd, kcal, 1', 'Rodd, kcal, 2', 'Rodd, kcal, 3'])
    boxes.forEach((b, i) => fireEvent.change(b, { target: { value: String(20 + i) } }))
    tap('Spara resultatet')
    expect(results[0].input).toEqual({ amounts: { 1: [20, 21, 22] } })
  })

  it('"Avsluta passet" with a time that is not saved asks for the result first, then finishes', async () => {
    session = race()
    renderPage()
    go()
    pass(60)
    tap('Varv klart')
    pass(60)
    tap('Klar', screen.getByTestId('wod-screen'))
    tap('Stäng', screen.getByRole('dialog', { name: 'Ditt resultat' }))
    tap(i18n.t('sessions:player.end'))
    expect(screen.queryByTestId('complete-sheet')).toBeNull()
    expect([box('Minuter').value, box('Sekunder').value]).toEqual(['2', '00'])
    tap('Spara resultatet')
    expect(results[0].input).toMatchObject({ time_s: 120 })
    expect(screen.getByTestId('complete-sheet')).toBeTruthy()
  })

  it('"Spara som klart" on a session left open asks for the time that is not saved too', () => {
    session = race()
    const page = renderPage()
    go()
    pass(51)
    tap('Avsluta klockan')
    tap('Stäng', screen.getByRole('dialog', { name: 'Ditt resultat' }))
    page.unmount()
    pass(5 * 3600)
    renderPage()
    tap(/Spara som klart/, screen.getByTestId('stale-sheet'))
    expect(completed).toEqual([])
    expect([box('Minuter').value, box('Sekunder').value]).toEqual(['0', '51'])
    tap('Spara resultatet')
    expect(results[0].input).toMatchObject({ time_s: 51 })
    tap('Spara och avsluta', screen.getByTestId('complete-sheet'))
    expect(completed).toHaveLength(1)
  })

  it('… while its clock still runs too, and "utan resultat" goes on to the finish as well', () => {
    session = scripted([row(0, 'Armhävning', { sets: [reps(10)] }), row(1, 'Knäböj', { sets: [reps(5)] }, null)], { format: 'amrap', duration_s: 300 })
    renderPage()
    fireEvent.click(within(screen.getByTestId('wod-card')).getAllByRole('button')[0])
    go()
    pass(90)
    tap('Mer', screen.getByTestId('wod-screen'))
    tap(i18n.t('sessions:player.end'), screen.getByTestId('session-menu'))
    expect(screen.getByTestId('wod-result')).toBeTruthy()
    pass(400)
    tap('Hoppa över utan resultat')
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: false }])
    expect(screen.getByTestId('complete-sheet')).toBeTruthy()
    expect(localStorage.getItem('fs.coach.wod.s1')).toBeNull()
  })
})
