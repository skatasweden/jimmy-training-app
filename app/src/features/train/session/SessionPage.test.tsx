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
    useExerciseMediaUrls: () => ({ data: undefined }), useExerciseImages: () => ({ data: undefined }),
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
// ── how the page is used: every exercise is open, a row is one set, tapping it shows that set alone ──

const tap = (name: string | RegExp, inside: HTMLElement = document.body) => fireEvent.click(within(inside).getAllByRole('button', { name })[0])
/** The set (or the round) that is alone on the screen. */
const layer = () => screen.getByTestId('set-module')
const noLayer = () => expect(screen.queryByTestId('set-module')).toBeNull()
const CARD = /^(exercise|interval|superset|list|wod)-card$/
const ROW = /^(set|round)-row$/
const cards = () => screen.getAllByTestId(CARD)
const nameOf = (card: Element | null | undefined) => card?.querySelector('h3')?.textContent
const cardOf = (name: string) => cards().find((c) => nameOf(c) === name)!
const rowsIn = (name?: string) => within(name ? cardOf(name) : screen.getByTestId('player')).queryAllByTestId(ROW)
/** "Set 1 | 5 × 80 kg", with "✓" when it is logged. */
const say = (row: Element) => `${row.children[0].textContent} | ${row.children[1].textContent}${row.getAttribute('data-state') === 'done' ? ' ✓' : ''}`
const rows = (name?: string) => rowsIn(name).map(say)
/** The rests under the rows, as they are counted: "2:00"; "1:42 …" for the one that runs. */
const restRows = (name: string) => within(cardOf(name)).queryAllByTestId('rest-row')
const breaks = (name: string) => restRows(name).map((r) => `${r.children[1].textContent}${r.getAttribute('data-running') === 'true' ? ' …' : ''}`)
/** Tap a row: number `n` of the card, else the first one that is not answered (of the whole page, or of one card). */
const open = (name?: string, n?: number) => fireEvent.click(n ? rowsIn(name)[n - 1] : rowsIn(name).find((r) => r.getAttribute('data-logged') === 'false')!)
const save = () => tap(/^Spara/, layer())
/** What a person does with a set that went as planned: tap its row, save. */
const klar = (name?: string, n?: number) => { open(name, n); save() }
/** Tap the row of a timed set and start its clock. */
const start = (name?: string, n?: number) => { open(name, n); tap(/^Starta \d/, layer()) }
/** "Knäböj, Set 1 av 2" — what the set on the screen is called. */
const inHand = () => layer().getAttribute('aria-label')
const field = (name: string) => within(layer()).getByRole('textbox', { name }) as HTMLInputElement
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } })
/** One of the rare things about an exercise: the dots on its card. */
const cardMenu = (name: string, action: string | RegExp) => { tap(`Mer om ${name}`); tap(action, screen.getByTestId(/^(exercise|block)-sheet$/)) }
const toast = () => screen.getByTestId('player-toast')
/** The non-breaking spaces of "8 × 62,5 kg" as ordinary ones. */
const plain = (text: string | null) => text?.replaceAll('\u00a0', ' ')
const end = () => tap('Klar med passet', screen.getByRole('main'))
/** The cards the page has gone to by itself ("Nästa övning", "Hoppa till"). */
const wentTo: Array<string | null | undefined> = []
Element.prototype.scrollIntoView = function (this: Element) { wentTo.push(nameOf(this)) }

describe('SessionPage — the player', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    localStorage.clear()
    session = base(); original = null; refreshFailed = false; writes.length = 0; verdicts.length = 0; completed.length = 0; order.length = 0; refuseComplete = false; failing.clear(); uploads.length = 0; removals.length = 0
    adjustments.length = 0; discarded.length = 0; wentTo.length = 0
    tapGuard.ms = 0 // tests tap through a workout at once; the double-tap test turns the guard on
  })
  afterEach(() => { vi.useRealTimers() })

  it('every exercise is open: title, progress, the day note, a card per exercise with what to do and a row per set — and nothing else to press', () => {
    renderPage()
    expect(screen.getByRole('heading', { name: 'Dag 1 — Ben' })).toBeTruthy()
    expect(screen.getByText(/0 av 4 set/)).toBeTruthy()
    expect(screen.getByText('Lugnt tempo.')).toBeTruthy()
    expect(cards().map(nameOf)).toEqual(['Knäböj', 'Planka'])
    expect(within(cardOf('Knäböj')).getByTestId('card-ask').textContent).toBe('2 set × 5 reps80 kgKnäna ut.')
    expect(rows('Knäböj')).toEqual(['Set 1 | 5 × 80 kg', 'Set 2 | 5 × 80 kg'])
    expect(rows('Planka')).toEqual(['Set 1 | 45 s', 'Set 2 | 45 s'])
    // a card is its rows, the rest after each and the dots: no steppers, no "Lägg till set", no "Teknik", no "Hoppa över"
    expect(within(cardOf('Knäböj')).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.getAttribute('data-testid'))).toEqual(['Mer om Knäböj', 'set-row', 'Starta vilan, 2:00', 'set-row', 'Starta vilan, 2:00'])
    // nothing comes after the last set of the session: no rest
    expect(breaks('Planka')).toEqual(['0:30'])
    expect(screen.queryAllByRole('textbox')).toEqual([])
    noLayer()
    expect(screen.queryByTestId('coach-dock')).toBeNull()
    // the end of the session is the last thing on the page
    expect(within(screen.getByRole('main')).getAllByRole('button').at(-1)!.textContent).toBe('Klar med passet')
  })

  it('tapping a set shows that set alone: which one, what the plan says, its values on steppers, one button that saves it', () => {
    renderPage()
    open('Knäböj', 2)
    expect(inHand()).toBe('Knäböj, Set 2 av 2')
    expect(within(layer()).getByTestId('set-ask').textContent).toBe('Plan: 5 × 80 kg')
    expect([field('Reps').value, field('Vikt (kg)').value]).toEqual(['5', '80'])
    expect([field('Reps').getAttribute('inputmode'), field('Vikt (kg)').getAttribute('inputmode')]).toEqual(['numeric', 'decimal'])
    expect(within(layer()).queryByText(/Set 1/)).toBeNull()
    save()
    expect(writes).toEqual([{ position: 0, setNumber: 2, input: { reps: 5, weight_kg: 80 } }])
  })

  it('closed without saving nothing is written, and what was typed is forgotten', () => {
    renderPage()
    open('Knäböj', 1)
    type('Reps', '3')
    tap('Stäng utan att spara', layer())
    noLayer()
    expect(writes).toEqual([])
    open('Knäböj', 1)
    expect(field('Reps').value).toBe('5')
  })

  it('a refresh that fails mid-session (bad signal in the gym) keeps the player — the session is still there', () => {
    refreshFailed = true
    renderPage()
    expect(screen.getByRole('heading', { name: 'Dag 1 — Ben' })).toBeTruthy()
    expect(rows()).toHaveLength(4)
  })

  it('saving a set logs that set only: the page is as it was with the row ticked, nothing closes or opens, and the rest the script gives starts; +15 s and skip', () => {
    renderPage()
    klar('Knäböj', 1)
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { reps: 5, weight_kg: 80 } }])
    noLayer()
    expect(rows()).toEqual(['Set 1 | 5 × 80 kg ✓', 'Set 2 | 5 × 80 kg', 'Set 1 | 45 s', 'Set 2 | 45 s'])
    expect(wentTo).toEqual([])
    const dock = screen.getByTestId('coach-dock')
    expect(dock.getAttribute('data-mode')).toBe('rest')
    expect(within(dock).getByRole('timer').textContent).toBe('2:00')
    expect(within(dock).getByText('Sedan: Set 2 · 5 × 80 kg')).toBeTruthy()
    fireEvent.click(within(dock).getByRole('button', { name: '+15 s' }))
    expect(within(dock).getByRole('timer').textContent).toBe('2:15')
    fireEvent.click(within(dock).getByRole('button', { name: 'Hoppa över vilan' }))
    expect(screen.queryByTestId('coach-dock')).toBeNull()
  })

  it('the last set of the session opens nothing by itself: "Klar med passet" is the person\'s to press', () => {
    renderPage()
    klar(); klar()
    for (const n of [1, 2]) { open('Planka', n); tap('Klar utan klocka', layer()) }
    expect(screen.getByText(/4 av 4 set/)).toBeTruthy()
    expect(cards().map((c) => c.getAttribute('data-complete'))).toEqual(['true', 'true'])
    expect(screen.queryByTestId('complete-sheet')).toBeNull()
    expect(screen.queryByTestId('coach-dock')).toBeNull()
    end()
    expect(screen.queryByTestId('finish-missing')).toBeNull()
  })

  it('plus and minus change the values: −1 rep and +2,5 kg are logged, and the next set of the same ask starts from them', () => {
    renderPage()
    open()
    tap('Minska Reps', layer()); tap('Öka Vikt (kg)', layer())
    expect(field('Vikt (kg)').value).toBe('82,5')
    save()
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { reps: 4, weight_kg: 82.5 } }])
    expect(rows('Knäböj')).toEqual(['Set 1 | 4 × 82,5 kg ✓', 'Set 2 | 5 × 82,5 kg'])
    open()
    expect([field('Reps').value, field('Vikt (kg)').value]).toEqual(['4', '82,5'])
    // a typed value (comma or dot) is taken as it is
    type('Vikt (kg)', '77,5')
    save()
    expect(writes[1]).toEqual({ position: 0, setNumber: 2, input: { reps: 4, weight_kg: 77.5 } })
  })

  it('kilos changed in the first set stand in every set after it that asks for the same — also over one that was skipped', () => {
    session = sessionOf([{ name: 'Bench', sets: [kg(5, 50), kg(5, 50), kg(5, 50), kg(3, 60)], rest_s: 90 }])
    renderPage()
    open(); type('Vikt (kg)', '55'); save()
    expect(rows()).toEqual(['Set 1 | 5 × 55 kg ✓', 'Set 2 | 5 × 55 kg', 'Set 3 | 5 × 55 kg', 'Set 4 | 3 × 60 kg'])
    open('Bench', 2); tap('Hoppa över', layer())
    expect(rows().slice(1)).toEqual(['Set 2 | Hoppade över', 'Set 3 | 5 × 55 kg', 'Set 4 | 3 × 60 kg'])
  })

  it('a logged set can be opened again: Spara rewrites it, "Ta bort loggningen" takes it back; Hoppa över skips a set; an extra set can be added', () => {
    renderPage()
    klar('Knäböj', 1)
    open('Knäböj', 1)
    expect(within(layer()).queryByRole('button', { name: 'Hoppa över' })).toBeNull()
    tap('Minska Reps', layer())
    save()
    expect(writes[1]).toEqual({ position: 0, setNumber: 1, input: { reps: 4, weight_kg: 80 } })
    open('Knäböj', 1)
    tap('Ta bort loggningen', layer())
    expect(writes[2]).toEqual({ position: 0, setNumber: 1, input: null })
    expect(rows('Knäböj')[0]).toBe('Set 1 | 5 × 80 kg')
    open('Knäböj', 1)
    tap('Hoppa över', layer())
    expect(writes[3]).toEqual({ position: 0, setNumber: 1, input: { skipped: true } })
    expect(rows('Knäböj')[0]).toBe('Set 1 | Hoppade över')
    cardMenu('Knäböj', 'Lägg till set')
    expect(rows('Knäböj')).toHaveLength(3)
    open('Knäböj', 2)
    expect(inHand()).toBe('Knäböj, Set 2 av 3')
    save()
    open('Knäböj', 3)
    expect(inHand()).toBe('Knäböj, Extra set 3')
    save()
    expect(writes.slice(4)).toMatchObject([{ position: 0, setNumber: 2 }, { position: 0, setNumber: 3, input: { reps: 5, weight_kg: 80 } }])
  })

  it('the dots of a card hold everything rare: how it is done, one more set, swap, later, and skipping what is left — with an "Ångra" instead of a question', () => {
    renderPage()
    tap('Mer om Knäböj')
    const sheet = screen.getByTestId('exercise-sheet')
    expect(within(sheet).getByText('Djupt, kontrollerat.')).toBeTruthy()
    expect(within(sheet).getAllByRole('button').slice(0, 4).map((b) => b.textContent)).toEqual(['Lägg till set', 'Byt övning', 'Gör övningen senare', 'Hoppa över övningen'])
    tap('Hoppa över övningen', sheet)
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: false }])
    expect(rows('Knäböj')).toEqual(['Set 1 | Hoppade över', 'Set 2 | Hoppade över'])
    expect(within(toast()).getByText('Resten av Knäböj hoppades över')).toBeTruthy()
  })

  it('a timed set runs on the clock: Starta opens the full-screen clock, the clock ticks the set off when it runs out, rests, and starts the next bout by itself', () => {
    session = { ...base(), logs: [1, 2].map((n) => ({ id: `a${n}`, exercise_id: 'ex1', workout_exercise_id: 'we1', position: 0, set_number: n, outcome: 'done' as const, reps: 5, weight_kg: 80, time_s: null, distance_m: null, rpe: null, rir: null, adjustment_note: null, prescribed: null, logged_at: '' })) }
    vi.useFakeTimers()
    renderPage()
    open('Planka', 1)
    fireEvent.click(within(layer()).getByRole('button', { name: 'Starta 0:45' }))
    noLayer()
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
    expect(rowsIn('Planka')[1].getAttribute('data-state')).toBe('running')
    // ended early: ticked with the seconds actually held, and the clock is gone
    act(() => { vi.advanceTimersByTime(10_000) })
    fireEvent.click(within(clock()).getByRole('button', { name: 'Klar' }))
    expect(writes[1]).toEqual({ position: 1, setNumber: 2, input: { time_s: 10 } })
    expect(screen.queryByTestId('coach-screen')).toBeNull()
    expect(rows('Planka')).toEqual(['Set 1 | 45 s ✓', 'Set 2 | 10 s ✓'])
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
    // the card says the share, the rows say the person's own kilos
    expect(within(cardOf('Knäböj')).getByTestId('card-ask').textContent).toContain('80 % av 1RM')
    expect(rows('Knäböj')).toEqual(['Set 1 | 5 × 95 kg', 'Set 2 | 5 × 95 kg'])
    expect(plain(within(cardOf('Knäböj')).getByTestId('previous-line').textContent)).toBe('Förra gången, 12 nov: 6 × 80 kg · 4 set')
    open()
    expect(within(layer()).getByTestId('set-ask').textContent).toBe('Plan: 5 × 80 % av 1RM')
    const shown = within(layer()).getByTestId('set-guide')
    expect(within(shown).getByText('95 kg')).toBeTruthy()
    expect(within(shown).getByText('Ditt max 120 kg')).toBeTruthy()
    expect(field('Vikt (kg)').value).toBe('95')
    // Spara logs the kilos that were shown — nobody typed them
    save()
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { reps: 5, weight_kg: 95 } }])
  })

  it('a zone set shows its level word with the person\'s targets as chips; the clock says the level instead of "Kör", with the targets under it, and hands over to the next zone by itself', () => {
    session = { ...relative({ kg: null, easy, hard }), logs: squatDone() }
    vi.useFakeTimers()
    renderPage()
    expect(rows('Löpning')).toEqual(['Set 1 | 5 min · Lätt', 'Set 2 | 30 s · Hårt'])
    open()
    const shown = within(layer()).getByTestId('set-guide')
    expect(shown.textContent).toBe('Lätt140–188 W114–133 slag/min4:44–5:21 /km')
    expect(within(shown).getByTestId('zone-bars').getAttribute('data-zone')).toBe('2')
    // the plan line says how long; the level is not repeated there
    expect(within(layer()).getByTestId('set-ask').textContent).toBe('Plan: 5 min')
    tap('Starta 5:00', layer())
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
    start()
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
    start()
    expect(within(screen.getByTestId('coach-screen')).getByText('Sedan: Sidoplanka')).toBeTruthy()
  })

  it('without abilities nothing is missing: the relative ask stands alone, the kilos are a faint dash, a zone says the effort it stands for', () => {
    // no max for the squat → no guide; a zone still has its level and its effort range
    const bare = (g: StepGuide) => guide({ zone: g.zone, level: g.level, rpe: g.rpe })
    session = relative({ kg: null, easy: bare(easy), hard: bare(hard) })
    renderPage()
    expect(rows('Knäböj')).toEqual(['Set 1 | 5 × 80 % av 1RM', 'Set 2 | 5 × 80 % av 1RM'])
    expect(screen.queryByTestId('previous-line')).toBeNull()
    open()
    expect(within(layer()).queryByTestId('set-guide')).toBeNull()
    expect([field('Vikt (kg)').value, field('Vikt (kg)').placeholder]).toEqual(['', '–'])
    // Spara still logs the set: no kilos are made up
    save()
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { reps: 5, weight_kg: null } }])
    open('Löpning', 1)
    expect(within(layer()).getByTestId('set-guide').textContent).toBe('LättAnsträngning 3–4 av 10')
  })

  it('a session from before abilities existed (no guides, no `previous`) plays as it always did', () => {
    const old = base()
    session = { ...old, previous: undefined as never, snapshot: { ...old.snapshot, abilities: null } }
    renderPage()
    expect(screen.queryByTestId('previous-line')).toBeNull()
    open()
    expect(screen.queryByTestId('set-guide')).toBeNull()
    expect(field('Vikt (kg)').value).toBe('80')
  })

  it('the finish sheet: what the session came to, RPE in one tap, a note → complete → Idag', async () => {
    renderPage()
    end()
    let sheet = screen.getByTestId('complete-sheet')
    // nothing is logged: it says what is missing, with a way back
    expect([...within(sheet).getByTestId('finish-missing').querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Knäböjinget loggat', 'Plankainget loggat'])
    tap('Tillbaka till passet', sheet)
    expect(screen.queryByTestId('complete-sheet')).toBeNull()
    end()
    sheet = screen.getByTestId('complete-sheet')
    // the sheet's title row names it once — no second heading under it
    expect(within(screen.getByRole('dialog')).getAllByText('Klar med passet', { selector: 'p, span' })).toHaveLength(1)
    fireEvent.click(within(sheet).getByRole('radio', { name: '8' }))
    fireEvent.change(within(sheet).getByPlaceholderText('Hur kändes det?'), { target: { value: 'Bra!' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Spara och avsluta' }))
    await waitFor(() => expect(completed).toEqual([{ rpe_session: 8, athlete_notes: 'Bra!', description: null }]))
    await waitFor(() => expect(screen.getByText('today page')).toBeTruthy())
  })

  it('the finish sheet (social): a description for the feed, the secret note says only you see it, and photos/videos upload at once', async () => {
    renderPage()
    end()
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
    end()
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
    end()
    const sheet = screen.getByTestId('complete-sheet')
    fireEvent.click(within(sheet).getByRole('button', { name: 'Spara och avsluta' }))
    await waitFor(() => expect(completed).toEqual([{ rpe_session: null, athlete_notes: null, description: 'Tungt idag' }]))
  })

  it('the exercise sheet takes a photo/video for that exercise', async () => {
    setSession({ ...base(), media: [{ id: 'm1', post_id: 's1', exercise_id: 'ex1', kind: 'image', mime: 'image/jpeg', size_bytes: 10, position: 0, url: 'https://x/a.jpg', poster_url: null, created_at: '' }, { id: 'm2', post_id: 's1', exercise_id: null, kind: 'image', mime: 'image/jpeg', size_bytes: 10, position: 1, url: 'https://x/b.jpg', poster_url: null, created_at: '' }] })
    renderPage()
    tap('Mer om Knäböj')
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
    tap('Mer om Knäböj')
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
    end()
    fireEvent.click(within(screen.getByTestId('complete-sheet')).getByRole('button', { name: 'Släng passet' }))
    expect(screen.queryByTestId('abandon-media-note')).toBeNull()
    cleanup()
    setSession({ ...base(), media: [{ id: 'm1', post_id: 's1', exercise_id: null, kind: 'image', mime: 'image/jpeg', size_bytes: 10, position: 0, url: 'https://x/a.jpg', poster_url: null, created_at: '' }] })
    renderPage()
    end()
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
/** Planka 3 × 60 s (rest 30), then a squat: a few timed sets keep a row each. */
const planks = () => sessionOf([{ name: 'Plank', sets: [timed(60), timed(60), timed(60)], rest_s: 30 }, { name: 'Squat', sets: [kg(5, 80)], rest_s: 60 }])
const sent = () => writes.map((w) => `${w.position}:${w.setNumber}`)
const dock = () => screen.getByTestId('coach-dock')
const clockNow = () => screen.queryByTestId('coach-screen') ?? screen.queryByTestId('coach-dock')
const clockLine = () => clockNow()?.textContent ?? 'no clock'
const timer = () => within(clockNow()!).getByRole('timer').textContent
const pass = (seconds: number) => { for (let i = 0; i < seconds; i++) act(() => { vi.advanceTimersByTime(1000) }) }
const minimise = () => fireEvent.click(screen.getByRole('button', { name: 'Visa passet' }))
/** The one button of an intervals card. */
const startIntervals = () => fireEvent.click(screen.getByTestId('interval-start'))
/** The dots at the top of the page. */
const menu = (name: string | RegExp) => {
  tap('Mer')
  tap(name, screen.getByTestId('session-menu'))
}

describe('SessionPage — you never get stuck (the owner\'s list §10)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    localStorage.clear()
    session = base(); original = null; refreshFailed = false; writes.length = 0; completed.length = 0; order.length = 0; refuseComplete = false; failing.clear(); adjustments.length = 0; discarded.length = 0; wentTo.length = 0
    tapGuard.ms = 0
  })
  afterEach(() => { vi.useRealTimers(); tapGuard.ms = 0 })

  it('the bug, reproduced and fixed — scenario 1: interval 3 of 8 stopped at 40 of 60 s, "Nästa" on the running clock: the 40 s are saved, the rest is skipped (never done), the page goes on to the next exercise; Ångra takes the skip back', () => {
    session = { ...intervals(), logs: [done(0, 1, { time_s: 60 }), done(0, 2, { time_s: 60 })] }
    vi.useFakeTimers()
    renderPage()
    startIntervals()
    const clock = screen.getByTestId('coach-screen')
    expect(clock.getAttribute('data-mode')).toBe('work')
    pass(40)
    // "Nästa" is on the running clock — one tap
    fireEvent.click(within(clock).getByTestId('clock-next'))
    expect(writes).toEqual([{ position: 0, setNumber: 3, input: { time_s: 40 } }])
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: false }])
    expect(screen.queryByTestId('coach-screen')).toBeNull()
    expect(wentTo).toEqual(['Knäböj'])
    expect(within(toast()).getByText('0:40 av 1:00 sparat · Resten av Intervaller hoppades över')).toBeTruthy()
    // the skipped sets read as skipped, not done
    const skipped = session.logs.filter((l) => l.position === 0 && l.outcome === 'skipped').map((l) => l.set_number)
    expect(skipped).toEqual([4, 5, 6, 7, 8])
    expect(screen.getByTestId('result-row').textContent).toContain('3 av 8 set')
    tap('Ångra', toast())
    expect(writes.slice(1)).toEqual([4, 5, 6, 7, 8].map((n) => ({ position: 0, setNumber: n, input: null })))
    expect(screen.getByTestId('interval-start').textContent).toBe('Fortsätt klockan')
  })

  it('scenario 1 (paused): the clock minimised and paused — "Nästa" is still on the dock and saves the time done before the pause', () => {
    session = intervals()
    vi.useFakeTimers()
    renderPage()
    startIntervals()
    pass(25)
    minimise()
    tap('Pausa', dock())
    pass(60)
    expect(within(dock()).getByText('Pausad')).toBeTruthy()
    tap('Nästa övning', dock())
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { time_s: 25 } }])
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: false }])
    expect(wentTo).toEqual(['Knäböj'])
  })

  it('the second dead end, fixed: saving another set while a timed set runs (clock minimised) saves the running set with its time instead of dropping it', () => {
    session = intervals()
    vi.useFakeTimers()
    renderPage()
    startIntervals()
    pass(30)
    minimise()
    klar('Knäböj')
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { time_s: 30 } }, { position: 1, setNumber: 1, input: { reps: 5, weight_kg: 80 } }])
  })

  it('while a clock runs "Nästa" is one tap away in every state: work, minimised, paused, rest — and the menu holds every other way out; without a clock the page itself is the way', () => {
    session = intervals()
    vi.useFakeTimers()
    renderPage()
    const nextButtons = () => [screen.queryByTestId('dock-next'), screen.queryByTestId('clock-next')].filter(Boolean)
    expect(nextButtons()).toHaveLength(0) // no clock: every exercise is open, scroll to it
    startIntervals()
    expect(nextButtons()).toHaveLength(1) // work, full clock
    tap('Pausa', screen.getByTestId('coach-screen'))
    expect(nextButtons()).toHaveLength(1) // paused
    minimise()
    expect(nextButtons()).toHaveLength(1) // paused, minimised
    tap('Fortsätt', dock())
    pass(61)
    expect(dock().getAttribute('data-mode')).toBe('rest')
    expect(nextButtons()).toHaveLength(1) // rest, minimised
    fireEvent.click(dock().querySelector('button')!) // open the full clock
    expect(nextButtons()).toHaveLength(1) // rest, full clock
    // the menu from the full clock: pause, skip the rest, next, start over, end
    fireEvent.click(screen.getByTestId('clock-menu'))
    for (const name of ['Pausa klockan', 'Hoppa över vilan', 'Nästa övning', 'Starta om passet', 'Klar med passet']) expect(within(screen.getByTestId('session-menu')).getByRole('button', { name: new RegExp(name) })).toBeTruthy()
  })

  it('scenario 2: an exercise done later (the rack is taken) — nothing is skipped, it moves last; Ångra puts it back', () => {
    renderPage()
    cardMenu('Knäböj', 'Gör övningen senare')
    expect(adjustments).toEqual([{ kind: 'order', order: [1, 0] }])
    expect(writes).toEqual([])
    expect(cards().map(nameOf)).toEqual(['Planka', 'Knäböj'])
    expect(within(toast()).getByText('Knäböj görs sist')).toBeTruthy()
    tap('Ångra', toast())
    expect(adjustments[1]).toEqual({ kind: 'order', order: [0, 1] })
  })

  it('scenario 2: a whole exercise skipped, then done after all — its rows still open, and a set of it rests like a new one', () => {
    renderPage()
    cardMenu('Knäböj', 'Hoppa över övningen')
    expect(rows('Knäböj')).toEqual(['Set 1 | Hoppade över', 'Set 2 | Hoppade över'])
    open('Knäböj', 1)
    tap('Ångra att du hoppade över', layer())
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: null }])
    expect(rows('Knäböj')[0]).toBe('Set 1 | 5 × 80 kg')
    klar('Knäböj', 2) // straight to the numbers: no need to un-skip first
    expect(writes[1]).toEqual({ position: 0, setNumber: 2, input: { reps: 5, weight_kg: 80 } })
    expect(dock().getAttribute('data-mode')).toBe('rest')
  })

  it('scenario 3: an exercise swapped during the session — picked from the list, Ångra puts the planned one back; the card says what it replaced', () => {
    renderPage()
    cardMenu('Knäböj', 'Byt övning')
    tap('Benpress', screen.getByTestId('swap-sheet'))
    expect(adjustments).toEqual([{ kind: 'swap', position: 0, exerciseId: 'ex9' }])
    expect(within(toast()).getByText('Bytt till Benpress')).toBeTruthy()
    tap('Ångra', toast())
    expect(adjustments[1]).toEqual({ kind: 'swap', position: 0, exerciseId: null })
    cleanup()
    const b = base()
    setSession({ ...b, snapshot: { ...b.snapshot, rows: [{ ...b.snapshot.rows[0], exercise_id: 'ex9', exercise: { id: 'ex9', name: 'Benpress', load_type: 'weight', movement_pattern: 'squat' }, swapped_from: b.snapshot.rows[0].exercise }, b.snapshot.rows[1]] } })
    renderPage()
    expect(screen.getByTestId('swapped-from').textContent).toBe('I stället för Knäböj')
  })

  it('scenario 4: a circuit ended after round 2 of 3 — "Nästa" skips the rest of the whole block; one exercise left out of one round skips only that set', () => {
    session = { ...sessionOf([
      { name: 'Bänk', sets: [kg(10, 20), kg(10, 20), kg(10, 20)], rest_s: 0, group: 'A' },
      { name: 'Rodd', sets: [kg(10, 20), kg(10, 20), kg(10, 20)], rest_s: 60, group: 'A' },
      { name: 'Planka', sets: [timed(45)], rest_s: 30 },
    ]), logs: [done(0, 1), done(1, 1), done(0, 2, { reps: 10, weight_kg: 20 })] }
    renderPage()
    // round 2: Rodd is left out of this round only
    open('Superset')
    expect(inHand()).toBe('Superset, Varv 2 av 3')
    tap('Hoppa över, Rodd', layer())
    save()
    expect(writes).toEqual([{ position: 1, setNumber: 2, input: { skipped: true } }])
    // the round is over with it: it rests as a round does
    expect(within(dock()).getByRole('timer').textContent).toBe('1:00')
    // end the circuit after round 2
    fireEvent.click(screen.getByTestId('dock-next'))
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: true }])
    expect(wentTo).toEqual(['Planka'])
  })

  it('scenario 5: more sets than planned survive a reload; fewer — what is left is skipped from the dots', () => {
    const { unmount } = renderPage()
    cardMenu('Knäböj', 'Lägg till set')
    expect(rows('Knäböj')).toHaveLength(3)
    unmount() // the page is reloaded
    renderPage()
    expect(rows('Knäböj')).toHaveLength(3)
    cleanup()
    session = { ...base(), logs: [done(0, 1, { reps: 5, weight_kg: 80 })] }
    renderPage()
    cardMenu('Knäböj', 'Hoppa över övningen')
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: false }])
    expect(rows('Knäböj').slice(0, 2)).toEqual(['Set 1 | 5 × 80 kg ✓', 'Set 2 | Hoppade över'])
  })

  it('scenario 6: forgot to stop the clock — the time of a logged set is corrected afterwards', () => {
    session = { ...planks(), logs: [done(0, 1, { time_s: 180 })] }
    renderPage()
    open('Plank', 1)
    type('Tid (s)', '60')
    save()
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { time_s: 60 } }])
  })

  it('scenarios 7 and 8: the screen locked, the app killed — the clock shows the right time when the player comes back', () => {
    session = intervals()
    vi.useFakeTimers()
    const { unmount } = renderPage()
    startIntervals()
    pass(5)
    unmount() // locked / another app / crashed
    vi.advanceTimersByTime(15_000)
    renderPage()
    expect(within(dock()).getByRole('timer').textContent).toBe('0:40')
    expect(screen.getByTestId('dock-next')).toBeTruthy()
  })

  it('scenario 10: a session open for days asks what to do — go on now, or save it dated by its last set', async () => {
    const start = Date.now() - 3 * 86_400_000
    session = { ...base(), started_at: new Date(start).toISOString(), logs: [done(0, 1, { reps: 5, weight_kg: 80, logged_at: new Date(start + 30 * 60_000).toISOString() })] }
    const { unmount } = renderPage()
    const sheet = screen.getByTestId('stale-sheet')
    expect(within(sheet).getByText(/Du startade det/)).toBeTruthy()
    tap('Fortsätt träna nu', sheet)
    expect(screen.queryByTestId('stale-sheet')).toBeNull()
    // the finish sheet counts start → last set, not three days
    end()
    expect(within(screen.getByTestId('complete-sheet')).getByText('30:00')).toBeTruthy()
    unmount()
    renderPage()
    tap(/Spara som klart/, screen.getByTestId('stale-sheet'))
    await waitFor(() => expect(completed).toEqual([{ rpe_session: null, athlete_notes: null }]))
  })

  it('scenario 11: "Nästa" on the clock of the last exercise goes to the finish: Spara och avsluta / Fortsätt senare / Släng passet — only Släng asks', async () => {
    session = { ...base(), logs: [done(0, 1), done(0, 2)] }
    renderPage()
    start('Planka')
    expect(screen.getByTestId('clock-next').textContent).toBe('Till avslutet')
    fireEvent.click(screen.getByTestId('clock-next'))
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 1, block: false }])
    const sheet = screen.getByTestId('complete-sheet')
    expect(within(sheet).getByRole('button', { name: 'Spara och avsluta' })).toBeTruthy()
    tap('Släng passet', sheet)
    expect(discarded).toEqual([])
    tap('Släng', screen.getByTestId('discard-confirm'))
    await waitFor(() => expect(discarded).toEqual(['s1']))
    await waitFor(() => expect(screen.getByText('today page')).toBeTruthy())
  })

  it('scenario 11: "Fortsätt senare" leaves the session open and goes to Idag', async () => {
    renderPage()
    end()
    tap('Fortsätt senare', screen.getByTestId('complete-sheet'))
    await waitFor(() => expect(screen.getByText('today page')).toBeTruthy())
    expect(completed).toEqual([])
    expect(discarded).toEqual([])
  })

  it('scenario 12: a double tap moves one step — the second tap of one on "Spara" lands on the page, and neither opens a set nor ends the session', () => {
    tapGuard.ms = 450
    vi.useFakeTimers()
    renderPage()
    open('Knäböj', 1)
    pass(1)
    save()
    open('Knäböj', 2) // the same double tap
    noLayer()
    end()
    expect(screen.queryByTestId('complete-sheet')).toBeNull()
    expect(writes).toHaveLength(1)
    pass(1)
    open('Knäböj', 2)
    expect(inHand()).toBe('Knäböj, Set 2 av 2')
  })
})

// ── the clock, the rows and the buttons say the same thing (docs/SESSION-PLAYER-STATES.md) ──

const maxReps = (time_s: number) => ({ time_s, max: 'reps' as const, load: free })
const carry = (time_s: number, value: number) => ({ time_s, load: { kind: 'kg' as const, value } })

describe('SessionPage — the clock and the sets agree', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    localStorage.clear()
    original = null; refreshFailed = false; writes.length = 0; completed.length = 0; order.length = 0; refuseComplete = false; failing.clear(); adjustments.length = 0; discarded.length = 0; wentTo.length = 0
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
    session = squats()
    renderPage()
    klar('Superset')
    expect(screen.getByTestId('dock-next').getAttribute('aria-label')).toBe('Hoppa över resten av varven')
    klar('Superset') // the last round of the superset
    expect(screen.getByTestId('dock-next').getAttribute('aria-label')).toBe('Nästa övning')
    expect(within(dock()).getByText(/^Sedan: Bench/)).toBeTruthy()
    fireEvent.click(screen.getByTestId('dock-next'))
    expect(adjustments).toEqual([])
    expect(wentTo).toEqual(['Bench'])
    expect(clockNow()).toBeNull()
    expect(screen.queryByTestId('player-toast')).toBeNull()
    // resting between the sets of Bench it has begun: Nästa skips what is left of it
    klar('Bench')
    fireEvent.click(screen.getByTestId('dock-next'))
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 2, block: false }])
  })

  it('… also when the coming exercise is the last one: the button does not say "Till avslutet" before it has begun', () => {
    session = { ...base(), logs: [done(0, 1)] }
    renderPage()
    klar()
    expect(screen.getByTestId('dock-next').getAttribute('aria-label')).toBe('Nästa övning')
    fireEvent.click(screen.getByTestId('dock-next'))
    expect(adjustments).toEqual([])
    expect(wentTo).toEqual(['Planka'])
    expect(screen.queryByTestId('complete-sheet')).toBeNull()
  })

  const circuit = () => sessionOf([
    { name: 'Plank', sets: [timed(60), timed(60)], rest_s: 0, group: 'A' },
    { name: 'Side', sets: [timed(60), timed(60)], rest_s: 30, group: 'A' },
    { name: 'Bench', sets: [kg(5, 50), kg(5, 50)], rest_s: 90 },
    { name: 'Row', sets: [kg(8, 40)], rest_s: 60 },
  ])

  it('"Hoppa över övningen" on another card leaves the running set alone', () => {
    session = circuit()
    renderPage()
    start(); pass(40); minimise()
    cardMenu('Bench', 'Hoppa över övningen')
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 2, block: false }])
    expect(writes).toEqual([])
    expect(dock().getAttribute('data-mode')).toBe('work')
    tap('Ångra', toast())
    expect(writes).toEqual([{ position: 2, setNumber: 1, input: null }, { position: 2, setNumber: 2, input: null }])
    expect(clockLine()).toContain('Plank')
  })

  it('… and during a rest the rest goes on', () => {
    session = squats()
    renderPage()
    klar(); pass(20)
    cardMenu('Row', 'Hoppa över övningen')
    expect(timer()).toBe('1:40')
    expect(within(dock()).getByText('Sedan: Varv 2 av 2 · Front + Back')).toBeTruthy()
  })

  it('… the rest of a superset skipped while one of its sets runs: that set is saved with its time, and Ångra leaves it saved', () => {
    session = circuit()
    renderPage()
    start(); pass(40)
    expect(screen.getByTestId('clock-next').textContent).toBe('Hoppa över resten av varven')
    fireEvent.click(screen.getByTestId('clock-next'))
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { time_s: 40 } }])
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: true }])
    expect(wentTo).toEqual(['Bench'])
    tap('Ångra', toast())
    expect(sent().slice(1)).toEqual(['1:1', '0:2', '1:2'])
  })

  const kettlebell = (loads: CoachStep['set'][], rest_s = 20) => {
    const s = sessionOf([{ name: 'KB', sets: loads, rest_s }, { name: 'Row', sets: [kg(8, 40)], rest_s: 60 }])
    s.snapshot.rows[0].exercise.load_type = 'weight'
    return s
  }
  const kilos = () => writes.map((w) => w.input?.weight_kg)
  /** Tap a timed row, change its kilos, start its clock. */
  const startWith = (value: string) => { open('KB'); type('Vikt (kg)', value); tap(/^Starta \d/, layer()) }

  it.each([['a rest between', 20], ['no rest between', 0]])('kilos changed on a timed set come along to the sets the clock starts by itself (%s)', (_name, rest) => {
    session = kettlebell([carry(40, 24), carry(40, 24), carry(40, 24)], rest)
    renderPage()
    startWith('32'); pass(200)
    expect(writes.map((w) => w.input?.time_s)).toEqual([40, 40, 40])
    expect(kilos()).toEqual([32, 32, 32])
    // the question about unlikely kilos was for the set where they were typed
    expect(writes.map((w) => !!w.input?.confirmed)).toEqual([false, true, true])
  })

  it('… with a free load too, never over a plan that asks for other kilos, and never with reps nobody did', () => {
    session = kettlebell([timed(40), timed(40)])
    renderPage()
    startWith('32'); pass(110)
    expect(kilos()).toEqual([32, 32])
    cleanup(); writes.length = 0; localStorage.clear()
    session = kettlebell([carry(40, 20), carry(40, 25), carry(40, 30)])
    renderPage()
    start('KB'); pass(170)
    expect(kilos()).toEqual([20, 25, 30])
    cleanup(); writes.length = 0; localStorage.clear()
    session = kettlebell([maxReps(40), maxReps(40)])
    renderPage()
    start('KB'); pass(41)
    type('Reps', '12'); type('Vikt (kg)', '16')
    save(); pass(65)
    expect(writes.at(-1)).toMatchObject({ setNumber: 2, input: { time_s: 40, weight_kg: 16 } })
    expect(writes.at(-1)!.input).not.toHaveProperty('reps')
  })

  it('what is typed for a set counts whoever starts its clock: kilos changed in the rest, while it runs, or the time itself', () => {
    session = kettlebell([carry(40, 24), carry(40, 24), carry(40, 24)])
    const page = renderPage()
    start('KB'); pass(41); minimise()
    open('KB') // set 2, in the rest before it
    type('Vikt (kg)', '28')
    pass(20) // the clock starts it by itself
    noLayer()
    minimise()
    open('KB')
    expect([inHand(), field('Vikt (kg)').value]).toEqual(['KB, Set 2 av 3', '28'])
    // while it runs there is nothing to save or skip: the clock is the way back, and closing keeps what was typed
    expect(within(layer()).getAllByRole('button').at(-1)!.textContent).toBe('Visa klockan')
    tap('Stäng', layer())
    page.unmount(); renderPage() // also over a reload
    pass(40)
    expect(kilos()).toEqual([24, 28])
    open('KB')
    type('Vikt (kg)', '30'); type('Tid (s)', '55')
    pass(20)
    expect(timer()).toMatch(/^0:5[45]$/)
    minimise(); open('KB')
    type('Vikt (kg)', '32')
    tap('Visa klockan', layer())
    pass(56)
    expect(writes.at(-1)).toEqual({ position: 0, setNumber: 3, input: { weight_kg: 32, time_s: 55 } })
  })

  it('… also when the set is ended early, or saved because another one is ticked', () => {
    session = kettlebell([carry(40, 24), carry(40, 24)])
    renderPage()
    start('KB'); pass(10); minimise()
    open('KB'); type('Vikt (kg)', '28'); tap('Stäng', layer())
    menu('Avsluta setet nu')
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { weight_kg: 28, time_s: 10 } }])
    start('KB'); pass(15); minimise()
    open('KB'); type('Vikt (kg)', '20'); tap('Stäng', layer())
    klar('Row')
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
    start(); pass(61); minimise()
    open('Superset')
    expect(inHand()).toBe('Carry, Varv 2 av 2')
    type('Vikt (kg)', '28')
    pass(61)
    expect(clockNow()?.getAttribute('data-mode')).toBe('work')
    pass(40)
    expect(writes[2]).toEqual({ position: 0, setNumber: 2, input: { weight_kg: 28, time_s: 40 } })
  })

  it('… and a reload while the clock runs keeps them', () => {
    session = kettlebell([carry(40, 24), carry(40, 24)])
    const page = renderPage()
    startWith('32'); pass(5)
    page.unmount()
    renderPage(); pass(36)
    expect(kilos()).toEqual([32])
  })

  it('an added timed set runs on the clock like the others: "Starta" never ticks it off by itself', () => {
    session = { ...sessionOf([{ name: 'Plank', sets: [timed(40)], rest_s: 60 }, { name: 'Row', sets: [kg(8, 40)], rest_s: 60 }]), logs: [done(0, 1, { time_s: 40 })] }
    renderPage()
    cardMenu('Plank', 'Lägg till set')
    open('Plank')
    expect(inHand()).toBe('Plank, Extra set 2')
    tap('Starta 0:40', layer())
    expect(writes).toEqual([])
    expect(clockNow()?.getAttribute('data-mode')).toBe('work')
    pass(41)
    expect(writes).toEqual([{ position: 0, setNumber: 2, input: { time_s: 40 } }])
    expect(clockNow()?.getAttribute('data-mode')).toBe('rest')
  })

  it('an exercise done out of order: the clock names its next set until it is finished, then goes on in the order, and what was left behind comes last', () => {
    session = squats()
    renderPage()
    klar('Bench')
    expect(within(dock()).getByText('Sedan: Set 2 · 5 × 50 kg')).toBeTruthy()
    klar('Bench')
    expect(sent()).toEqual(['2:1', '2:2'])
    expect(within(dock()).getByText(/^Sedan: Row/)).toBeTruthy()
    klar('Row')
    expect(within(dock()).getByText('Sedan: Varv 1 av 2 · Front + Back')).toBeTruthy()
  })

  it('… and after a reload during the rest', () => {
    session = squats()
    const page = renderPage()
    klar('Bench')
    page.unmount()
    renderPage()
    expect(within(dock()).getByText('Sedan: Set 2 · 5 × 50 kg')).toBeTruthy()
  })

  it('a timed superset begun with its second exercise does not pass over round 1 of the first', () => {
    session = circuit()
    renderPage()
    expect(rows('Superset').slice(0, 2)).toEqual(['Varv 1 | Plank 1 min', 'Varv 1 | Side 1 min'])
    start('Superset', 2)
    expect(clockLine()).toContain('Side')
    pass(61); pass(31)
    expect(clockLine()).toContain('Plank')
    expect(clockLine()).toContain('Varv 1 av 2')
  })

  it('a round added to a superset is done before the next exercise, and the clock names it', () => {
    session = { ...squats(), logs: [done(0, 1, { reps: 5, weight_kg: 60 }), done(1, 1, { reps: 5, weight_kg: 80 })] }
    renderPage()
    cardMenu('Superset', 'Lägg till varv')
    expect(rows('Superset')).toHaveLength(3)
    klar('Superset')
    expect(within(dock()).getByText('Sedan: Varv 3 av 3 · Front + Back')).toBeTruthy()
    expect(timer()).toBe('2:00')
    klar('Superset')
    expect(sent()).toEqual(['0:2', '1:2', '0:3', '1:3'])
    expect(writes.slice(2).map((w) => w.input)).toEqual([{ reps: 5, weight_kg: 60 }, { reps: 5, weight_kg: 80 }])
    expect(timer()).toBe('2:00') // the rest after the round
    expect(clockLine()).toContain('Sedan: Bench')
  })

  it('an added set logged first does not make the clock pass over the planned ones, and rests as the sets do', () => {
    session = sessionOf([{ name: 'Bench', sets: [{ ...kg(5, 50), rest_s: 90 }, { ...kg(5, 50), rest_s: 90 }] }, { name: 'Row', sets: [kg(8, 40)], rest_s: 60 }])
    renderPage()
    cardMenu('Bench', 'Lägg till set')
    klar('Bench', 3)
    expect(timer()).toBe('1:30')
    expect(within(dock()).getByText('Sedan: Set 1 · 5 × 50 kg')).toBeTruthy()
    expect(rows('Bench')).toHaveLength(3) // no fourth
  })

  it('on the last exercise an added set waits for its turn; not wanted after all it is taken away, and the clock stops', () => {
    session = { ...base(), logs: [done(0, 1), done(0, 2), done(1, 1)] }
    renderPage()
    cardMenu('Planka', 'Lägg till set')
    open('Planka'); tap('Klar utan klocka', layer())
    expect(timer()).toBe('0:30')
    open('Planka')
    expect(inHand()).toBe('Planka, Extra set 3')
    tap('Hoppa över', layer())
    expect(rows('Planka')).toHaveLength(2)
    expect(clockNow()).toBeNull()
  })

  it('sets are added one after the other, and an added timed round starts by itself', () => {
    session = { ...circuit(), logs: [done(0, 1, { time_s: 60 })] }
    renderPage()
    cardMenu('Superset', 'Lägg till varv')
    start('Superset'); pass(61); pass(31)
    expect(clockLine()).toContain('Varv 2 av 3')
    cleanup(); localStorage.clear()
    session = { ...base(), logs: [done(0, 1), done(0, 2)] }
    renderPage()
    cardMenu('Knäböj', 'Lägg till set'); cardMenu('Knäböj', 'Lägg till set')
    expect(rows('Knäböj').map((r) => r.split(' | ')[0])).toEqual(['Set 1', 'Set 2', 'Set 3', 'Set 4'])
  })

  const amrapPair = () => sessionOf([
    { name: 'Burpees', sets: [maxReps(40), maxReps(40)], rest_s: 0, group: 'A' },
    { name: 'Squats', sets: [maxReps(40), maxReps(40)], rest_s: 20, group: 'A' },
  ])

  it('correcting or skipping another set never stops the one that is running', () => {
    session = amrapPair()
    renderPage()
    start(); pass(41)
    expect(clockLine()).toContain('Squats')
    pass(10); minimise()
    open('Superset', 1) // Burpees, done
    expect(inHand()).toBe('Burpees, Varv 1 av 2')
    type('Reps', '15')
    save()
    expect(writes.at(-1)).toMatchObject({ position: 0, setNumber: 1, input: { reps: 15 } })
    expect(writes).toHaveLength(2)
    expect(dock().getAttribute('data-mode')).toBe('work')
    open('Superset', 3)
    tap('Hoppa över', layer())
    expect(writes.at(-1)).toEqual({ position: 0, setNumber: 2, input: { skipped: true } })
    expect(dock().getAttribute('data-mode')).toBe('work')
  })

  it('"max reps" sets that follow each other: the rest asks for the first one\'s number, then the next; the finish sheet says what is still missing', () => {
    session = amrapPair()
    renderPage()
    start(); pass(81)
    expect(clockNow()?.getAttribute('data-mode')).toBe('rest')
    expect(inHand()).toBe('Burpees, Varv 1 av 2')
    type('Reps', '15'); save()
    expect(inHand()).toBe('Squats, Varv 1 av 2')
    type('Reps', '20'); save()
    noLayer()
    pass(20); pass(81) // round 2, nobody writes anything
    expect(inHand()).toBe('Burpees, Varv 2 av 2')
    tap('Stäng utan att spara', layer())
    end()
    const sheet = screen.getByTestId('complete-sheet')
    expect(within(sheet).getByTestId('finish-uncounted').textContent).toContain('2 set')
    tap('Skriv in', within(sheet).getByTestId('finish-uncounted'))
    expect(screen.queryByTestId('complete-sheet')).toBeNull()
    expect(inHand()).toBe('Burpees, Varv 2 av 2')
    type('Reps', '14'); save()
    expect(inHand()).toBe('Squats, Varv 2 av 2')
    type('Reps', '18'); save()
    end()
    expect(screen.queryByTestId('finish-uncounted')).toBeNull()
  })

  it('"max reps" on a clock in a superset asks after every round, and only the kilos come along', () => {
    session = sessionOf([
      { name: 'Burpee', sets: Array.from({ length: 3 }, () => ({ ...maxReps(20), load: { kind: 'kg' as const, value: 10 } })), rest_s: 0, group: 'A' },
      { name: 'Front', sets: [kg(3, 60), kg(3, 60), kg(3, 60)], rest_s: 30, group: 'A' },
      { name: 'Row', sets: [kg(8, 40)], rest_s: 60 },
    ])
    renderPage()
    start(); pass(21)
    expect(inHand()).toBe('Burpee, Varv 1 av 3')
    type('Reps', '12'); type('Vikt (kg)', '12'); save()
    klar('Superset')
    tap('Hoppa över vilan', dock())
    start('Superset'); pass(21)
    expect(writes.at(-1)).toEqual({ position: 0, setNumber: 2, input: { reps: null, weight_kg: 12, time_s: 20 } })
    expect(inHand()).toBe('Burpee, Varv 2 av 3')
    expect(field('Reps').value).toBe('')
    type('Reps', '9'); save()
    klar('Superset')
    tap('Hoppa över vilan', dock())
    start('Superset'); pass(21)
    tap('Stäng utan att spara', layer()) // the number of the last round is left for later
    end()
    expect(screen.getByTestId('finish-uncounted').textContent).toContain('ett set')
  })

  it('reps being typed when the rest runs out stay: the next set starts behind them, and Spara does not stop it', () => {
    session = sessionOf([{ name: 'Situps', sets: [maxReps(30), maxReps(30), maxReps(30)], rest_s: 15 }, { name: 'Row', sets: [kg(8, 40)] }])
    renderPage()
    start(); pass(31)
    type('Reps', '21')
    pass(16)
    expect(dock().getAttribute('data-mode')).toBe('work')
    expect([inHand(), field('Reps').value]).toEqual(['Situps, Set 1 av 3', '21'])
    save()
    expect(writes.at(-1)).toMatchObject({ setNumber: 1, input: { reps: 21 } })
    expect(dock().getAttribute('data-mode')).toBe('work')
    pass(30)
    expect(writes.filter((w) => w.setNumber === 2)).toEqual([{ position: 0, setNumber: 2, input: { time_s: 30 } }])
  })

  it('… and the answer of the server arriving meanwhile does not empty the box', () => {
    session = sessionOf([{ name: 'Situps', sets: [maxReps(30), maxReps(30)], rest_s: 15 }])
    renderPage()
    start(); pass(31)
    type('Reps', '21')
    act(() => setSession({ ...session, logs: session.logs.map((l) => ({ ...l, id: 'from-the-server' })) }))
    expect(field('Reps').value).toBe('21')
  })

  it('another set taken in hand during the rest: the clock does not start over it', () => {
    session = sessionOf([{ name: 'Plank', sets: [timed(45), timed(45)], rest_s: 30 }, { name: 'Squat', sets: [kg(5, 80)], rest_s: 60 }])
    renderPage()
    start('Plank'); pass(46); minimise()
    open('Squat')
    pass(31)
    expect(clockNow()).toBeNull()
    expect(inHand()).toBe('Squat')
    pass(60)
    expect(writes).toHaveLength(1)
  })

  it('the clock follows its set, not a place in the list: "Gör övningen senare", its Ångra or a new order from an AI does not make it log another exercise', () => {
    session = sessionOf([{ name: 'Squat', sets: [kg(5, 80), kg(5, 80)], rest_s: 60 }, { name: 'Plank', sets: [timed(30), timed(30)], rest_s: 20 }, { name: 'Side', sets: [timed(45), timed(45)], rest_s: 20 }])
    renderPage()
    cardMenu('Squat', 'Gör övningen senare')
    start('Plank'); pass(3)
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

  const openFinish = () => menu('Klar med passet')
  const finish = () => screen.getByTestId('complete-sheet')

  it('the finish sheet stops the clock: nothing is ticked behind it, closing it goes on where it was', () => {
    session = intervals()
    renderPage()
    startIntervals(); pass(10)
    openFinish()
    pass(300)
    expect(writes).toEqual([])
    tap('Stäng', screen.getByRole('dialog', { name: 'Klar med passet' }))
    expect(timer()).toBe('0:50')
    expect(within(clockNow()!).getByText('Pausad')).toBeTruthy()
  })

  it('… and saving sends the set that was running, with the time done, before the session is finished', async () => {
    session = intervals()
    renderPage()
    startIntervals(); pass(45)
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
    tap('Stäng', screen.getByRole('dialog', { name: 'Klar med passet' }))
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

  const at = (iso: string) => vi.setSystemTime(new Date(iso))

  it('left in a rest and opened the next day: nothing starts or ticks behind the question, and the session keeps its day', async () => {
    session = { ...planks(), started_at: new Date().toISOString() }
    const page = renderPage()
    start('Plank'); pass(65)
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
    start('Plank'); pass(5)
    if (paused) tap('Pausa', screen.getByTestId('coach-screen'))
    page.unmount()
    at('2026-12-23T17:00:00Z')
    renderPage()
    pass(5)
    expect([writes, clockNow()]).toEqual([[], null])
    tap('Fortsätt träna nu')
    expect(rows('Plank')[0]).toBe('Set 1 | 1 min')
  })

  it('a phone locked over the end of a set: the set is ticked, and the rest counts from when it ended', () => {
    session = planks()
    const page = renderPage()
    start('Plank'); pass(5)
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
    start('Plank'); pass(5)
    page.unmount()
    act(() => { vi.advanceTimersByTime(300_000) })
    renderPage()
    pass(100)
    expect(writes).toHaveLength(1)
    expect(clockNow()).toBeNull()
    expect(rows('Plank')).toEqual(['Set 1 | 1 min ✓', 'Set 2 | 1 min', 'Set 3 | 1 min'])
  })

  it('a tick that fails says so, also when the next one gets through', async () => {
    session = base()
    failing.add('0:1')
    renderPage()
    klar()
    open('Planka'); tap('Klar utan klocka', layer())
    await act(async () => { await vi.advanceTimersByTimeAsync(10) })
    expect(screen.getByRole('alert').textContent).toBe('Något gick fel. Försök igen.')
  })

  it('an exercise swapped half-way starts without the old one\'s kilos', () => {
    session = { ...squats(), logs: [done(0, 1, { reps: 5, weight_kg: 100 })] }
    renderPage()
    expect(rows('Superset')[1]).toBe('Varv 2 | 5 × 100 kg + 5 × 80 kg')
    const row = session.snapshot.rows[0]
    act(() => setSession({ ...session, snapshot: { ...session.snapshot, rows: [{ ...row, exercise_id: 'ex9', exercise: { ...row.exercise, id: 'ex9', name: 'Goblet' }, swapped_from: row.exercise }, ...session.snapshot.rows.slice(1)] } }))
    open('Superset', 2)
    expect(field('Vikt (kg), Goblet').value).toBe('')
    expect(field('Vikt (kg), Back').value).toBe('80')
  })
})

// ── an ordinary superset is one card, one row per go (spec 2026-12-23 §A) ──

describe('SessionPage — the superset card', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    localStorage.clear()
    original = null; refreshFailed = false; writes.length = 0; completed.length = 0; order.length = 0; refuseComplete = false; failing.clear(); adjustments.length = 0; discarded.length = 0; wentTo.length = 0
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
  const rounds = () => rows('Superset')
  const ask = () => within(cardOf('Superset')).getByTestId('card-ask').textContent
  /** The exercises of the round on the screen. */
  const inRound = () => within(layer()).queryAllByTestId('module-exercise').map((x) => x.getAttribute('aria-label'))
  const numbers = (name: string) => [field(`Reps, ${name}`).value, field(`Vikt (kg), ${name}`).value]
  /** The coming round on the big clock: a line per exercise, "name|what it asks for". */
  const asks = () => [...screen.getByTestId('clock-round').children].map((p) => [...p.children].map((e) => e.textContent).join('|'))

  it('one card, one row per round, one tap per go: both sets are logged in order, the rest starts once', () => {
    session = pair()
    renderPage()
    expect(cards().map(nameOf)).toEqual(['Superset', 'Bench'])
    expect(within(cardOf('Superset')).getAllByTestId('superset-exercise').map((e) => e.textContent)).toEqual(['Front3 × 60 kg', 'Back3 × 80 kg'])
    expect(ask()).toBe('3 varvGör dem direkt efter varandra')
    expect(breaks('Superset')).toEqual(['2:00', '2:00', '2:00'])
    expect(rounds()).toEqual([1, 2, 3].map((n) => `Varv ${n} | 3 × 60 kg + 3 × 80 kg`))
    open('Superset')
    expect(inHand()).toBe('Superset, Varv 1 av 3')
    expect(inRound()).toEqual(['Front', 'Back'])
    expect([numbers('Front'), numbers('Back')]).toEqual([['3', '60'], ['3', '80']])
    tap('Spara varv 1', layer())
    expect(writes).toEqual([
      { position: 0, setNumber: 1, input: { reps: 3, weight_kg: 60 } },
      { position: 1, setNumber: 1, input: { reps: 3, weight_kg: 80 } },
    ])
    expect(timer()).toBe('2:00')
    expect(within(dock()).getByText('Sedan: Varv 2 av 3 · Front + Back')).toBeTruthy()
    expect(rounds()[0]).toBe('Varv 1 | 3 × 60 kg + 3 × 80 kg ✓')
    // the big clock says the round, and what to put on the bar
    fireEvent.click(dock().querySelector('button')!)
    expect(screen.getByTestId('coach-screen').textContent).toContain('Varv 2 av 3')
    expect(asks()).toEqual(['Front|3 × 60 kg', 'Back|3 × 80 kg'])
    minimise()
    klar('Superset'); klar('Superset')
    expect(sent()).toEqual(['0:1', '1:1', '0:2', '1:2', '0:3', '1:3'])
    expect(cardOf('Superset').getAttribute('data-complete')).toBe('true')
    expect(timer()).toBe('2:00')
    expect(clockLine()).toContain('Sedan: Bench')
  })

  it('three exercises are one go too, and the card is called a circuit', () => {
    session = sessionOf([
      { name: 'Front', sets: [kg(3, 60), kg(3, 60)], rest_s: 0, group: 'A' },
      { name: 'Back', sets: [kg(3, 80), kg(3, 80)], rest_s: 0, group: 'A' },
      { name: 'Jump', sets: [{ reps: 5, load: { kind: 'bodyweight' as const } }, { reps: 5, load: { kind: 'bodyweight' as const } }], rest_s: 90, group: 'A' },
    ])
    renderPage()
    expect(rows('Cirkel')[0]).toBe('Varv 1 | 3 × 60 kg + 3 × 80 kg + 5 reps')
    open('Cirkel')
    expect(inHand()).toBe('Cirkel, Varv 1 av 2')
    expect(inRound()).toEqual(['Front', 'Back', 'Jump'])
    save()
    expect(sent()).toEqual(['0:1', '1:1', '2:1'])
    expect(timer()).toBe('1:30')
  })

  it('a rest between the exercises: a row per exercise, with the clock between them', () => {
    session = pair({ front: { rest_s: 30 } })
    renderPage()
    expect(ask()).toBe('3 varv')
    expect(breaks('Superset').slice(0, 2)).toEqual(['0:30', '2:00'])
    expect(rounds().slice(0, 2)).toEqual(['Varv 1 | Front 3 × 60 kg', 'Varv 1 | Back 3 × 80 kg'])
    open('Superset')
    expect(inHand()).toBe('Front, Varv 1 av 3')
    save()
    expect(sent()).toEqual(['0:1'])
    expect(timer()).toBe('0:30')
    expect(within(dock()).getByText('Sedan: Back · 3 × 80 kg')).toBeTruthy()
    klar('Superset')
    expect(sent()).toEqual(['0:1', '1:1'])
    expect(timer()).toBe('2:00')
    expect(within(dock()).getByText('Sedan: Varv 2 av 3 · Front')).toBeTruthy()
  })

  it('a different rest after each round, and between the exercises in one round only', () => {
    session = pair({ front: { sets: [kg(3, 60), { ...kg(3, 60), rest_s: 20 }, kg(3, 60)] }, back: { sets: [{ ...kg(3, 80), rest_s: 60 }, { ...kg(3, 80), rest_s: 180 }, kg(3, 80)] } })
    renderPage()
    expect(rounds()).toEqual(['Varv 1 | 3 × 60 kg + 3 × 80 kg', 'Varv 2 | Front 3 × 60 kg', 'Varv 2 | Back 3 × 80 kg', 'Varv 3 | 3 × 60 kg + 3 × 80 kg'])
    const after = [[2, '1:00'], [3, '0:20'], [4, '3:00'], [6, '2:00']]
    for (const expected of after) { klar('Superset'); expect([sent().length, timer()]).toEqual(expected) }
  })

  it.each([
    ['the second has fewer', { back: { sets: [kg(3, 80), kg(3, 80)] } }, 'Front', ['0:1', '1:1', '0:2', '1:2', '0:3']],
    ['the first has fewer', { front: { sets: [kg(3, 60), kg(3, 60)] } }, 'Back', ['0:1', '1:1', '0:2', '1:2', '1:3']],
  ])('different numbers of sets: the last round holds only the exercise that has a set in it (%s)', (_name, more, only, ticked) => {
    session = pair(more)
    renderPage()
    expect(rounds()[2]).toContain(`Varv 3 | ${only} 3 ×`)
    klar('Superset'); klar('Superset')
    expect(within(dock()).getByText(`Sedan: Varv 3 av 3 · ${only}`)).toBeTruthy()
    klar('Superset')
    expect(sent()).toEqual(ticked)
    expect(timer()).toBe('2:00')
    expect(cardOf('Superset').getAttribute('data-complete')).toBe('true')
  })

  it('a timed exercise keeps its clock: the go stops before it, and two timed ones follow each other by themselves', () => {
    session = sessionOf([
      { name: 'Front', sets: [kg(3, 60), kg(3, 60)], rest_s: 0, group: 'A' },
      { name: 'Plank', sets: [timed(30), timed(30)], rest_s: 0, group: 'A' },
      { name: 'Side', sets: [timed(20), timed(20)], rest_s: 60, group: 'A' },
    ])
    renderPage()
    expect(rows('Cirkel').slice(0, 3)).toEqual(['Varv 1 | Front 3 × 60 kg', 'Varv 1 | Plank 30 s', 'Varv 1 | Side 20 s'])
    klar('Cirkel')
    expect(sent()).toEqual(['0:1'])
    expect(clockNow()).toBeNull() // it waits for the person to get down on the floor
    start('Cirkel'); pass(31)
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
    expect(rows('Cirkel')[3]).toBe('Varv 2 | Front 3 × 60 kg')
  })

  it('kilos changed for one exercise are logged with it and come along to the next round, for that exercise only', () => {
    session = pair()
    renderPage()
    open('Superset')
    type('Vikt (kg), Back', '85')
    save()
    expect(writes.map((w) => w.input?.weight_kg)).toEqual([60, 85])
    expect(rounds()).toEqual(['Varv 1 | 3 × 60 kg + 3 × 85 kg ✓', 'Varv 2 | 3 × 60 kg + 3 × 85 kg', 'Varv 3 | 3 × 60 kg + 3 × 85 kg'])
    klar('Superset')
    expect(writes.slice(2).map((w) => w.input?.weight_kg)).toEqual([60, 85])
  })

  it('one exercise left out of a round: the other keeps what was typed, both are written with the one tap, and it can be taken back before', () => {
    session = pair()
    renderPage()
    open('Superset')
    type('Vikt (kg), Back', '85')
    act(() => setSession({ ...session, logs: [...session.logs] })) // the server answers something meanwhile
    tap('Hoppa över, Front', layer())
    expect(within(layer()).queryByRole('textbox', { name: 'Vikt (kg), Front' })).toBeNull()
    tap('Ångra, Front', layer())
    expect(numbers('Front')).toEqual(['3', '60'])
    tap('Hoppa över, Front', layer())
    save()
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { skipped: true } }, { position: 1, setNumber: 1, input: { reps: 3, weight_kg: 85 } }])
    expect(timer()).toBe('2:00')
    expect(rounds()[0]).toBe('Varv 1 | Back 3 × 85 kg ✓')
  })

  it('a finished round is corrected: only what was changed is written, and no clock is touched', () => {
    session = pair()
    renderPage()
    klar('Superset'); pass(10)
    open('Superset', 1)
    type('Reps, Back', '2')
    save()
    expect(writes.slice(2)).toEqual([{ position: 1, setNumber: 1, input: { reps: 2, weight_kg: 80 } }])
    expect(timer()).toBe('1:50')
    // what was typed is saved: the numbers are the log's from now on, also when it is changed elsewhere
    act(() => setSession({ ...session, logs: session.logs.map((l) => (l.position === 1 ? { ...l, reps: 1 } : l)) }))
    open('Superset', 1)
    expect(numbers('Back')).toEqual(['1', '80'])
    tap('Ta bort loggningen', layer())
    expect(writes.slice(3)).toEqual([{ position: 0, setNumber: 1, input: null }, { position: 1, setNumber: 1, input: null }])
    expect(rounds()[0]).toBe('Varv 1 | 3 × 60 kg + 3 × 80 kg')
    expect(timer()).toBe('1:50')
  })

  it('"Hoppa över hela varvet" skips the whole go, and does not rest after a round nobody did', () => {
    session = pair()
    renderPage()
    open('Superset')
    tap('Hoppa över hela varvet', layer())
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { skipped: true } }, { position: 1, setNumber: 1, input: { skipped: true } }])
    expect(clockNow()).toBeNull()
    expect(rounds()[0]).toBe('Varv 1 | Hoppade över')
  })

  /** What can be done with one exercise of the superset: the dots of the card, then its name. */
  const memberMenu = (name: string, action: string) => { cardMenu('Superset', name); tap(action, screen.getByTestId('exercise-sheet')) }

  it('one exercise skipped for the rest of the session: the other goes on alone and rests as the round does; Ångra takes it back', () => {
    session = pair()
    renderPage()
    klar('Superset')
    memberMenu('Back', 'Hoppa över övningen')
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 1, block: false }])
    expect(within(toast()).getByText('Resten av Back hoppades över')).toBeTruthy()
    expect(timer()).toBe('2:00') // the rest goes on
    expect(within(dock()).getByText('Sedan: Varv 2 av 3 · Front')).toBeTruthy()
    tap('Ångra', toast())
    expect(writes.slice(2)).toEqual([{ position: 1, setNumber: 2, input: null }, { position: 1, setNumber: 3, input: null }])
    expect(within(dock()).getByText('Sedan: Varv 2 av 3 · Front + Back')).toBeTruthy()
  })

  it('… skipped after the first one of a round with a rest between: the rest becomes the one after the round, from when the set was done', () => {
    session = pair({ front: { rest_s: 30 } })
    renderPage()
    klar('Superset'); pass(10)
    expect(timer()).toBe('0:20')
    memberMenu('Back', 'Hoppa över övningen')
    expect(timer()).toBe('1:50')
    expect(within(dock()).getByText('Sedan: Varv 2 av 3 · Front')).toBeTruthy()
  })

  it('… and its running clock is saved with the time done first', () => {
    session = sessionOf([
      { name: 'Plank', sets: [timed(60), timed(60)], rest_s: 0, group: 'A' },
      { name: 'Front', sets: [kg(3, 60), kg(3, 60)], rest_s: 45, group: 'A' },
    ])
    renderPage()
    start(); pass(40); minimise()
    memberMenu('Plank', 'Hoppa över övningen')
    expect(writes).toEqual([{ position: 0, setNumber: 1, input: { time_s: 40 } }])
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: false }])
    expect(within(toast()).getByText('0:40 av 1:00 sparat · Resten av Plank hoppades över')).toBeTruthy()
    expect(clockNow()).toBeNull()
  })

  it('"Hoppa över vilan" ends the rest and starts nothing by itself', () => {
    session = pair()
    renderPage()
    klar('Superset')
    tap('Hoppa över vilan', dock())
    expect(clockNow()).toBeNull()
    expect(sent()).toHaveLength(2)
  })

  it('"Nästa" says that it skips what is left of the superset, asks nothing, and can be undone; the dots of the card can do the same', () => {
    session = pair()
    renderPage()
    klar('Superset')
    expect(screen.getByTestId('dock-next').getAttribute('aria-label')).toBe('Hoppa över resten av varven')
    fireEvent.click(screen.getByTestId('dock-next'))
    expect(adjustments).toEqual([{ kind: 'skip-rest', position: 0, block: true }])
    expect(wentTo).toEqual(['Bench'])
    tap('Ångra', toast())
    expect(sent().slice(2)).toEqual(['0:2', '1:2', '0:3', '1:3'])
    cardMenu('Superset', 'Hoppa över resten av varven')
    expect(adjustments[1]).toEqual({ kind: 'skip-rest', position: 0, block: true })
  })

  it('an exercise of it is tapped: its film and how it is done, alone on the screen; it is swapped from its own dots, and the card has no swap for the pair', () => {
    session = pair()
    renderPage()
    fireEvent.click(within(cardOf('Superset')).getAllByTestId('superset-exercise')[1])
    const film = screen.getByTestId('exercise-film')
    expect(within(film).getByRole('heading', { name: 'Back' })).toBeTruthy()
    expect(within(film).getByText('Djupt, kontrollerat.')).toBeTruthy()
    tap('Mer om Back', film)
    tap('Byt övning', screen.getByTestId('exercise-sheet'))
    tap('Benpress', screen.getByTestId('swap-sheet'))
    expect(adjustments).toEqual([{ kind: 'swap', position: 1, exerciseId: 'ex9' }])
    tap('Mer om Superset')
    expect(within(screen.getByTestId('block-sheet')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Lägg till varv', 'Gör det här senare', 'Hoppa över resten av varven', 'Front', 'Back'])
  })

  it('a round added after the plan, and taken away again', () => {
    session = { ...pair(), logs: [1, 2, 3].flatMap((n) => [done(0, n, { reps: 3, weight_kg: 60 }), done(1, n, { reps: 3, weight_kg: 80 })]) }
    renderPage()
    cardMenu('Superset', 'Lägg till varv')
    open('Superset')
    expect(inHand()).toBe('Superset, Varv 4 av 4')
    tap('Hoppa över hela varvet', layer())
    expect(writes).toEqual([])
    expect(rounds()).toHaveLength(3)
    cardMenu('Superset', 'Lägg till varv')
    klar('Superset')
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
    klar('Cirkel')
    fireEvent.click(dock().querySelector('button')!)
    expect(asks()).toEqual(['Bulgarian split squat med hantlar|10 × 22,5 kg', 'Enbens rumänska marklyft|10 × 27,5 kg', `Hängande benlyft|12 × ${words}`])
    const [first, , third] = [...screen.getByTestId('clock-round').children].map((p) => [...p.children].map((e) => e.className))
    expect(first).toEqual(['min-w-0 truncate', 'shrink-0'])
    expect(third).toEqual(['min-w-0 truncate', 'min-w-0 truncate']) // a load written as words must not push the page wide
  })

  it('the last round of the workout has no rest after it — until something is left', () => {
    session = sessionOf([
      { name: 'Bench', sets: [kg(5, 50)], rest_s: 90 },
      { name: 'Front', sets: [kg(3, 60), kg(3, 60)], rest_s: 0, group: 'A' },
      { name: 'Back', sets: [kg(3, 80), kg(3, 80)], rest_s: 60, group: 'A' },
    ])
    session.logs = [done(0, 1)]
    renderPage()
    klar('Superset')
    expect(timer()).toBe('1:00')
    cardMenu('Superset', 'Lägg till varv')
    klar('Superset')
    expect(timer()).toBe('1:00')
    klar('Superset')
    expect(clockNow()).toBeNull()
    // the same last round with an exercise from before it left to do
    cleanup(); localStorage.clear()
    session = { ...session, logs: [done(1, 1), done(2, 1)] }
    renderPage()
    klar('Superset')
    expect(timer()).toBe('1:00')
  })

  it('… nor does an added last set of an ordinary exercise', () => {
    session = sessionOf([{ name: 'Bench', sets: [kg(5, 50)], rest_s: 90 }])
    renderPage()
    cardMenu('Bench', 'Lägg till set')
    klar('Bench')
    expect(timer()).toBe('1:30')
    klar('Bench')
    expect(clockNow()).toBeNull()
  })

  it('an uneven superset that ends the workout rests before the added rounds too', () => {
    session = sessionOf([
      { name: 'Front', sets: [kg(3, 60), kg(3, 60), kg(3, 60)], rest_s: 0, group: 'A' },
      { name: 'Back', sets: [kg(3, 80), kg(3, 80)], rest_s: 120, group: 'A' },
    ])
    renderPage()
    klar('Superset'); klar('Superset')
    cardMenu('Superset', 'Lägg till varv'); cardMenu('Superset', 'Lägg till varv')
    expect(rounds().slice(2)).toEqual(['Varv 3 | Front 3 × 60 kg', 'Varv 4 | 3 × 60 kg + 3 × 80 kg', 'Varv 5 | 3 × 60 kg + 3 × 80 kg'])
    klar('Superset')
    expect(timer()).toBe('2:00')
    pass(10)
    klar('Superset')
    expect(timer()).toBe('2:00')
  })

  it('kilos nobody has given are asked for: the box is empty, and the ask stands over it', () => {
    session = pair({ back: { sets: Array.from({ length: 3 }, () => ({ reps: 3, load: { kind: 'percent_rm' as const, value: 80 } })) } })
    renderPage()
    expect(rounds()[0]).toBe('Varv 1 | 3 × 60 kg + 3 × 80 % av 1RM')
    open('Superset')
    expect([numbers('Front'), numbers('Back')]).toEqual([['3', '60'], ['3', '']])
    expect(within(layer()).getAllByTestId('set-ask').map((e) => e.textContent)).toEqual(['Plan: 3 × 60 kg', 'Plan: 3 × 80 % av 1RM'])
  })

  it('reloaded in the middle of a round, and a session from before the card: what is logged stays, the rest of the round is done with the same tap', () => {
    session = { ...pair(), logs: [done(0, 1, { reps: 3, weight_kg: 62.5 })] } // the old player ticked one at a time
    const page = renderPage()
    expect(rounds()[0]).toBe('Varv 1 | 3 × 62,5 kg + 3 × 80 kg')
    klar('Superset'); pass(30)
    expect(writes).toEqual([{ position: 1, setNumber: 1, input: { reps: 3, weight_kg: 80 } }])
    page.unmount()
    renderPage()
    expect(timer()).toBe('1:30')
    expect(rounds()).toEqual(['Varv 1 | 3 × 62,5 kg + 3 × 80 kg ✓', 'Varv 2 | 3 × 62,5 kg + 3 × 80 kg', 'Varv 3 | 3 × 62,5 kg + 3 × 80 kg'])
  })

  it('a tick that fails says so, and the other one of the same tap is kept', async () => {
    vi.useRealTimers()
    session = pair()
    failing.add('0:1')
    renderPage()
    klar('Superset')
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    expect(sent()).toEqual(['1:1'])
  })

  it('"Förra gången" is the same row last time, when the exercise is in the workout twice', () => {
    session = pair()
    const last = (weight_kg: number) => [{ set_number: 1, outcome: 'done' as const, reps: 3, weight_kg, time_s: null, distance_m: null, calories: null }]
    session.previous = { ex2: { date: '2026-11-23T10:00:00Z', sets: [...last(77.5), ...last(40)], by_row: { 1: last(77.5), 5: last(40) } } } as unknown as Session['previous']
    renderPage()
    expect(screen.queryByTestId('previous-line')).toBeNull() // it stands with the exercise, not on the card
    fireEvent.click(within(cardOf('Superset')).getAllByTestId('superset-exercise')[1])
    const line = plain(within(screen.getByTestId('exercise-film')).getByTestId('previous-line').textContent)
    expect(line).toContain('3 × 77,5 kg')
    expect(line).not.toContain('40 kg')
  })

  it('done out of order: a superset begun later is finished before the clock goes on to what was left', () => {
    session = sessionOf([
      { name: 'Bench', sets: [kg(5, 50)], rest_s: 90 },
      { name: 'Front', sets: [kg(3, 60), kg(3, 60)], rest_s: 0, group: 'A' },
      { name: 'Back', sets: [kg(3, 80), kg(3, 80)], rest_s: 120, group: 'A' },
    ])
    renderPage()
    klar('Superset')
    expect(clockLine()).toContain('Sedan: Varv 2 av 2 · Front + Back')
    klar('Superset')
    expect(clockLine()).toContain('Sedan: Bench')
  })
})

// ── intervals, and many small things: a card each (spec 2026-12-23-session-view) ──

describe('SessionPage — intervals and lists', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    localStorage.clear()
    original = null; refreshFailed = false; writes.length = 0; completed.length = 0; order.length = 0; refuseComplete = false; failing.clear(); adjustments.length = 0; discarded.length = 0; wentTo.length = 0
    tapGuard.ms = 0
    vi.useFakeTimers({ now: new Date('2026-12-23T18:00:00Z') })
  })
  afterEach(() => { cleanup(); vi.useRealTimers() })

  const zoned = (time_s: number, value: number) => ({ time_s, load: { kind: 'zone' as const, value } })
  /** Rodd: 4 rounds of 45 s easy and 15 s hard, nothing between them. */
  const rounds = () => sessionOf([{ name: 'Rodd', sets: Array.from({ length: 8 }, (_, i) => (i % 2 ? zoned(15, 4) : zoned(45, 2))), rest_s: 0 }, { name: 'Bench', sets: [kg(5, 50), kg(5, 50)], rest_s: 90 }])
  const card = () => screen.getByTestId('interval-card')
  const warmup = (n: number, more: RowSpec[] = [{ name: 'Bench', sets: [kg(5, 50), kg(5, 50)], rest_s: 90 }]) => sessionOf([...Array.from({ length: n }, (_, i): RowSpec => ({ name: `Move ${i + 1}`, sets: i === 1 ? [timed(30)] : [{ reps: 10, load: { kind: 'bodyweight' } }] })), ...more])

  it('intervals are one line and one button: the clock plays them from start to end, and the card says how many rounds were done', () => {
    session = rounds()
    renderPage()
    expect(rows('Rodd')).toEqual([])
    expect(within(card()).getByTestId('card-ask').textContent).toMatch(/^4 varv: 45 s lätt, 15 s hårt/)
    startIntervals()
    pass(4 * 60 + 1)
    expect(sent()).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => `0:${n}`))
    expect(card().getAttribute('data-complete')).toBe('true')
    expect(screen.getByTestId('result-row').textContent).toContain('Alla 4 varv')
    expect(screen.queryByTestId('interval-start')).toBeNull()
  })

  it('while its clock runs the button shows the clock; ended early it goes on from the round that is left', () => {
    session = rounds()
    renderPage()
    startIntervals(); pass(70); minimise()
    tap('Visa klockan', card())
    fireEvent.click(screen.getByTestId('clock-menu'))
    tap('Avsluta setet nu', screen.getByTestId('session-menu'))
    // the set after it started by itself: pause it, look at the page
    minimise()
    expect(within(card()).getByTestId('card-count').textContent).toBe('1 av 4')
    expect(within(card()).queryByTestId('interval-start')).toBeNull()
  })

  it('done without the clock: one number, how many — the ones done as planned, the others skipped; Ångra takes back exactly that', () => {
    session = rounds()
    renderPage()
    tap('Skriv in utan klocka', card())
    expect(inHand()).toBe('Rodd, Resultat')
    expect(field('Varv du klarade').value).toBe('4')
    tap('Minska Varv du klarade', layer())
    save()
    expect(writes.map((w) => w.input)).toEqual([45, 15, 45, 15, 45, 15].map((time_s): SetLogInput => ({ time_s })).concat([{ skipped: true }, { skipped: true }]))
    expect(clockNow()).toBeNull()
    expect(screen.getByTestId('result-row').textContent).toContain('3 av 4 varv')
    expect(within(toast()).getByText('Loggat: 3 av 4 varv')).toBeTruthy()
    tap('Ångra', toast())
    expect(session.logs).toEqual([])
    expect(screen.getByTestId('interval-start').textContent).toBe('Starta klockan')
  })

  it('the result is corrected, or taken away, from its row', () => {
    session = rounds()
    renderPage()
    tap('Skriv in utan klocka', card()); save()
    fireEvent.click(screen.getByTestId('result-row'))
    type('Varv du klarade', '2'); save()
    expect(session.logs.filter((l) => l.outcome === 'skipped').map((l) => l.set_number).sort()).toEqual([5, 6, 7, 8])
    fireEvent.click(screen.getByTestId('result-row'))
    tap('Ta bort loggningen', layer())
    expect(session.logs).toEqual([])
  })

  it('four or more exercises of one set each are one list, "Uppvärmning" when it comes first: a line each, and one button for all that is left', () => {
    session = warmup(4)
    renderPage()
    expect(cards().map(nameOf)).toEqual(['Uppvärmning', 'Bench'])
    expect(rowsIn('Uppvärmning').map((r) => r.textContent)).toEqual(['Move 110 reps', 'Move 230 s', 'Move 310 reps', 'Move 410 reps'])
    // a line opens that exercise alone; saving it starts no rest over a warm-up
    open('Uppvärmning')
    expect(inHand()).toBe('Uppvärmning, 1 av 4, Move 1')
    save()
    expect(writes).toMatchObject([{ position: 0, setNumber: 1, input: { reps: 10 } }])
    expect(clockNow()).toBeNull()
    tap('Allt i listan är gjort', cardOf('Uppvärmning'))
    expect(sent()).toEqual(['0:1', '1:1', '2:1', '3:1'])
    expect(writes[1].input).toEqual({ time_s: 30 })
    expect(cardOf('Uppvärmning').getAttribute('data-complete')).toBe('true')
    expect(clockNow()).toBeNull()
    expect(within(toast()).getByText('3 övningar loggade')).toBeTruthy()
    tap('Ångra', toast())
    expect(session.logs.map((l) => l.position)).toEqual([0]) // the one done before stays
  })

  it('three are cards of their own; a list that is the whole workout is not called a warm-up', () => {
    session = warmup(3)
    renderPage()
    expect(cards().map(nameOf)).toEqual(['Move 1', 'Move 2', 'Move 3', 'Bench'])
    cleanup()
    session = warmup(5, [])
    renderPage()
    expect(cards().map(nameOf)).toEqual(['Ett set av varje'])
  })

  it('a long workout: the title opens a list of what there is and what is left, and a tap goes there', () => {
    session = { ...sessionOf(['Bench', 'Row', 'Squat', 'Press', 'Curl'].map((name) => ({ name, sets: [kg(5, 50), kg(5, 50)], rest_s: 60 }))), logs: [done(0, 1), done(0, 2), done(1, 1)] }
    renderPage()
    tap('Hoppa till')
    const list = screen.getByTestId('jump-sheet')
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(['Bench', 'Rowset 2 saknas', 'Squat', 'Press', 'Curl'])
    tap('Press', list)
    expect(wentTo).toEqual(['Press'])
    expect(screen.queryByTestId('jump-sheet')).toBeNull()
  })

  it('one green button at a time: while a clock waits to be started, "Klar med passet" is quiet', () => {
    const last = () => within(screen.getByRole('main')).getAllByRole('button').at(-1)!
    session = rounds()
    renderPage()
    expect(last().className).not.toContain('bg-accent')
    tap('Skriv in utan klocka', card()); save()
    expect(last().className).toContain('bg-accent')
  })

  it('the finish says what is missing of each card in its own words', () => {
    session = { ...rounds(), logs: [done(0, 1), done(0, 2), done(1, 1)] }
    renderPage()
    end()
    expect([...screen.getByTestId('finish-missing').querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Rodd2 av 8', 'Benchset 2 saknas'])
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
    cardMenu('Knäböj', 'Lägg till set')
    klar()
    expect(screen.getByTestId('coach-dock')).toBeTruthy()
    expect(Object.keys(localStorage).filter((k) => k.includes('s1')).length).toBeGreaterThan(0)
    tap('Mer')
    const items = within(screen.getByTestId('session-menu')).getAllByRole('button').map((b) => b.textContent)
    expect(items.indexOf('Starta om passet')).toBe(items.indexOf('Klar med passet') - 1)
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
    expect(rows('Knäböj')).toEqual(['Set 1 | 5 × 80 kg', 'Set 2 | 5 × 80 kg']) // no added set either
    expect(Object.keys(localStorage).filter((k) => k.includes('s1'))).toEqual([])
  })

  it('refused (bad signal): says so, and the session is untouched', async () => {
    refuseRestart = true
    renderPage()
    klar()
    menu('Starta om passet')
    tap('Starta om', sheet())
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    expect(screen.queryByTestId('restart-sheet')).toBeNull()
    expect(rows('Knäböj')).toEqual(['Set 1 | 5 × 80 kg ✓', 'Set 2 | 5 × 80 kg'])
    expect(screen.getByTestId('coach-dock')).toBeTruthy()
  })

  it('without signal nothing is thrown away, now or later: it says so at once, and the rest goes on', async () => {
    renderPage()
    klar()
    onlineManager.setOnline(false)
    menu('Starta om passet')
    tap('Starta om', sheet())
    expect(screen.getByRole('alert').textContent).toBe('Ingen anslutning — försök igen.')
    expect(screen.queryByTestId('restart-sheet')).toBeNull()
    expect(within(screen.getByTestId('coach-dock')).queryByText('Pausad')).toBeNull()
    end()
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
    klar()
    menu('Starta om passet')
    tap('Starta om', sheet())
    tap('Avbryt', sheet())
    end()
    await act(async () => { through(); await slowLine })
    expect(restarted).toEqual([])
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByTestId('complete-sheet')).toBeTruthy() // what was opened since stays
    // the same for "Släng passet", whichever way the person goes on
    for (const back of [() => tap('Avbryt', screen.getByTestId('discard-confirm')), () => tap('Stäng', screen.getAllByRole('dialog').at(-1))]) {
      slowLine = new Promise((r) => { through = r })
      if (!screen.queryByTestId('complete-sheet')) end()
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
    if (!screen.queryByTestId('complete-sheet')) end()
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
    expect(within(screen.getByTestId('session-menu')).getByRole('button', { name: 'Klar med passet' })).toBeTruthy()
  })
})

describe('SessionPage — the rest is started by the person, and "back" closes what is open', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    localStorage.clear()
    window.history.replaceState(null, '')
    session = base(); original = null; refreshFailed = false; writes.length = 0; completed.length = 0; order.length = 0; refuseComplete = false; failing.clear(); adjustments.length = 0; discarded.length = 0; wentTo.length = 0
    tapGuard.ms = 0
  })
  afterEach(() => { cleanup(); vi.useRealTimers() })
  const frozen = () => vi.useFakeTimers({ now: new Date('2026-12-23T18:00:00Z') })
  const wait = (s: number) => act(() => { vi.advanceTimersByTime(s * 1000) })
  const rest = (name: string, n: number) => fireEvent.click(restRows(name)[n - 1])
  const dockTime = () => within(screen.getByTestId('coach-dock')).getByRole('timer').textContent

  it('one tap on the rest under a set starts it, whether the set is saved or not; it counts down there too, and a tap on it shows the clock large', () => {
    frozen()
    renderPage()
    rest('Knäböj', 1)
    expect(writes).toEqual([])
    expect(breaks('Knäböj')).toEqual(['2:00 …', '2:00'])
    wait(18)
    expect([breaks('Knäböj')[0], dockTime()]).toEqual(['1:42 …', '1:42'])
    expect(within(screen.getByTestId('coach-dock')).getByText('Sedan: Set 2 · 5 × 80 kg')).toBeTruthy()
    rest('Knäböj', 1)
    expect(screen.getByTestId('coach-screen').getAttribute('data-mode')).toBe('rest')
    expect(within(screen.getByTestId('coach-screen')).getByRole('timer').textContent).toBe('1:42')
  })

  it('the rest that saving a set starts is the same one: it counts down under that set', () => {
    frozen()
    renderPage()
    klar('Knäböj', 1)
    wait(5)
    expect(breaks('Knäböj')).toEqual(['1:55 …', '2:00'])
  })

  it('a set saved during the rest the person started, or after it, does not start it over; the next set rests as ever', () => {
    frozen()
    renderPage()
    rest('Knäböj', 1)
    wait(30)
    klar('Knäböj', 1)
    expect(breaks('Knäböj')).toEqual(['1:30 …', '2:00'])
    wait(91)
    expect(screen.queryByTestId('coach-dock')).toBeNull()
    klar('Knäböj', 2)
    expect(breaks('Knäböj')).toEqual(['2:00', '2:00 …'])
    cleanup()

    localStorage.clear(); session = base()
    renderPage()
    rest('Knäböj', 2)
    wait(121)
    klar('Knäböj', 1); klar('Knäböj', 2)
    expect(writes.map((x) => x.setNumber)).toEqual([1, 2, 1, 2])
    expect(screen.queryByTestId('coach-dock')).toBeNull()
  })

  it('after a rest the person started nothing begins by itself while the set before it is not written down', () => {
    frozen()
    renderPage()
    rest('Planka', 1)
    wait(31)
    expect(screen.queryByTestId('coach-dock')).toBeNull()
    expect(screen.queryByTestId('coach-screen')).toBeNull()
  })

  it('"Nästa" in a rest the person started skips nothing: the sets before it may be done and not written down', () => {
    renderPage()
    rest('Knäböj', 2)
    expect(within(screen.getByTestId('coach-dock')).getByText('Sedan: Planka · 45 s')).toBeTruthy()
    fireEvent.click(screen.getByTestId('dock-next'))
    expect(adjustments).toEqual([])
    expect(wentTo).toEqual(['Planka'])
    expect(screen.queryByTestId('coach-dock')).toBeNull()
  })

  const swipeBack = async () => {
    const popped = new Promise((r) => window.addEventListener('popstate', r, { once: true }))
    await act(async () => { window.history.back(); await popped })
  }

  it('back from a set, the large clock or a menu is back among the exercises: the page is still there and nothing is saved', async () => {
    renderPage()
    open('Knäböj', 1)
    await swipeBack()
    noLayer()
    expect(rows('Knäböj')).toHaveLength(2)
    expect(writes).toEqual([])
    rest('Knäböj', 1); rest('Knäböj', 1)
    fireEvent.click(screen.getByTestId('clock-menu'))
    // two layers: one at a time
    await swipeBack()
    expect(screen.queryByTestId('session-menu')).toBeNull()
    expect(screen.getByTestId('coach-screen')).toBeTruthy()
    await swipeBack()
    expect(screen.queryByTestId('coach-screen')).toBeNull()
    expect(screen.getByTestId('coach-dock')).toBeTruthy()
    expect(screen.queryByTestId('today')).toBeNull()
  })

  it('a set closed on the page takes its step out of the history again, and leaving from a sheet leaves none behind', async () => {
    renderPage()
    const level = () => (window.history.state as { layer?: number } | null)?.layer ?? 0
    open('Knäböj', 1)
    expect(level()).toBe(1)
    save()
    await waitFor(() => expect(level()).toBe(0))
    end()
    expect(level()).toBe(1)
    tap('Fortsätt senare', screen.getByTestId('complete-sheet'))
    await waitFor(() => expect(screen.getByTestId('today')).toBeTruthy())
    expect(level()).toBe(0)
  })
})
