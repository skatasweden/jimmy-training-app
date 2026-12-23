import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query'
import type { ReactNode } from 'react'

const apiJson = vi.fn()
vi.mock('@/lib/api-client', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/api-client')>()
  return { ...mod, apiJson: (...args: unknown[]) => apiJson(...args) }
})

import { ApiError } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import { useAdjustSession, useBlockResult, useCompleteSession, useDiscardSession, useEndSession, useLogSet, useRestartSession, type Session, type SetLog } from './useSessions'

/**
 * The writes of a session in progress against a small server: they reach it in the order they were
 * made, the one that ends the session last, and one that fails takes back only what it showed.
 */
const sent: string[] = []
let stored: SetLog[] = []
let open = true
/** Answer (or refuse) a request; null = the server does its work. */
let fail: (url: string, method: string) => Error | null = () => null
let latency = (_url: string) => 10

const row = (position: number, group: string | null = null) => ({ position, workout_exercise_id: `we${position}`, exercise_id: `ex${position}`, exercise: { id: `ex${position}`, name: `Ex ${position}`, load_type: 'weight', movement_pattern: 'other' }, superset_group: group, prescription: { sets: [1, 2, 3].map(() => ({ reps: 5, load: { kind: 'free' } })) } })
const session = (over: Partial<Session> = {}) => ({ id: 's1', status: open ? 'in_progress' : 'completed', logs: stored, snapshot: { rows: [row(0), row(1)] }, block_results: {}, ...over }) as unknown as Session
const log = (position: number, set_number: number, outcome = 'done') => ({ id: `db-${position}-${set_number}`, position, set_number, outcome, exercise_id: `ex${position}` }) as unknown as SetLog

async function server(url: string, init: { method?: string; body?: string } = {}): Promise<unknown> {
  const method = init.method ?? 'GET'
  const path = url.replace('/api/sessions/o1/s1', '').replace(/\?.*/, '')
  if (method !== 'GET') sent.push(`${method} ${path}`)
  await new Promise((r) => setTimeout(r, latency(path)))
  const refused = fail(path, method)
  if (refused) throw refused
  if (method === 'GET') return session()
  if (path === '/restart') { open = true; return session({ id: 's2', logs: [] }) }
  if (!open) throw new ApiError(409, 'not_in_progress')
  const set = path.match(/rows\/(\d+)\/sets\/(\d+)$/)
  if (set) stored = [...stored.filter((l) => !(l.position === Number(set[1]) && l.set_number === Number(set[2]))), ...(method === 'PUT' ? [log(Number(set[1]), Number(set[2]))] : [])]
  if (path === '/complete' || path === '/discard') open = false
  return session()
}

describe('the writes of a session in progress', () => {
  let qc: QueryClient
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  const hook = <T,>(use: () => T): T => renderHook(use, { wrapper }).result.current
  const shown = () => qc.getQueryData<Session>(qk.session('o1', 's1'))!.logs.map((l) => `${l.position}:${l.set_number}`)

  beforeEach(() => {
    vi.useFakeTimers()
    qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    sent.length = 0; stored = []; open = true; fail = () => null; latency = () => 10
    apiJson.mockReset()
    apiJson.mockImplementation(server)
    qc.setQueryData(qk.session('o1', 's1'), session())
  })
  afterEach(() => { onlineManager.setOnline(true); vi.useRealTimers() })

  const ways: Array<[string, () => Promise<unknown>]> = [
    ['"Spara och avsluta"', () => hook(() => useCompleteSession('o1', 's1')).mutateAsync({})],
    ['"Spara det" when another workout is started', () => hook(() => useEndSession('o1')).mutateAsync({ sessionId: 's1', how: 'finish' })],
    ['"Släng passet" (it can be brought back, with its sets)', () => hook(() => useDiscardSession('o1')).mutateAsync({ sessionId: 's1', wanted: () => true })],
  ]

  it('one tap on a superset is two ticks: both are shown at once, and without signal they wait and go out in the order they were done', async () => {
    const tick = hook(() => useLogSet('o1', 's1'))
    onlineManager.setOnline(false)
    for (const setNumber of [1, 2]) for (const position of [0, 1]) void tick.mutateAsync({ position, setNumber, input: {} })
    await pass(1)
    expect(shown()).toEqual(['0:1', '1:1', '0:2', '1:2'])
    expect(sent).toEqual([])
    onlineManager.setOnline(true)
    await pass(200)
    expect(sent).toEqual(['PUT /rows/0/sets/1', 'PUT /rows/1/sets/1', 'PUT /rows/0/sets/2', 'PUT /rows/1/sets/2'])
    expect(shown()).toEqual(['0:1', '1:1', '0:2', '1:2'])
  })

  it('… and one of them that is refused does not take the other with it', async () => {
    const tick = hook(() => useLogSet('o1', 's1'))
    fail = (url) => (url === '/rows/0/sets/1' ? new ApiError(400, 'validation_failed') : null)
    const first = tick.mutateAsync({ position: 0, setNumber: 1, input: {} }).catch(() => 'refused')
    void tick.mutateAsync({ position: 1, setNumber: 1, input: {} })
    await pass(200)
    expect(await first).toBe('refused')
    expect(shown()).toEqual(['1:1'])
    expect(stored.map((l) => l.position)).toEqual([1])
  })

  it.each(ways)('%s waits for the ticks made without signal', async (_name, end) => {
    const tick = hook(() => useLogSet('o1', 's1'))
    onlineManager.setOnline(false)
    for (const setNumber of [1, 2, 3]) { tick.mutate({ position: 0, setNumber, input: {} }); await pass(1) }
    const ended = end()
    await pass(50)
    expect(sent).toEqual([])
    onlineManager.setOnline(true)
    await pass(200)
    await ended
    expect(sent).toHaveLength(4)
    expect(sent.slice(0, 3)).toEqual([1, 2, 3].map((n) => `PUT /rows/0/sets/${n}`))
    expect(stored).toHaveLength(3)
  })

  it.each(ways)('%s waits for slow ticks', async (_name, end) => {
    latency = (path) => (path.includes('/sets/') ? 1500 : 100)
    const tick = hook(() => useLogSet('o1', 's1'))
    tick.mutate({ position: 0, setNumber: 1, input: {} }); await pass(1)
    tick.mutate({ position: 0, setNumber: 2, input: {} }); await pass(1)
    const ended = end()
    await pass(5000)
    await ended
    expect(stored).toHaveLength(2)
  })

  it('two ticks that both fail are both taken back, and what the server has is shown', async () => {
    stored = [log(1, 1)]
    qc.setQueryData(qk.session('o1', 's1'), session())
    fail = (_path, method) => (method === 'PUT' ? new Error('no signal') : null)
    const tick = hook(() => useLogSet('o1', 's1'))
    const errors: unknown[] = []
    for (const setNumber of [1, 2]) { tick.mutateAsync({ position: 0, setNumber, input: {} }).catch((e) => errors.push(e)); await pass(1) }
    expect(shown()).toEqual(['1:1', '0:1', '0:2'])
    await pass(20_000)
    expect(errors).toHaveLength(2)
    expect(shown()).toEqual(['1:1'])
  })

  it('a correction that fails puts the old set back, and leaves the other ticks alone', async () => {
    stored = [log(0, 1)]
    qc.setQueryData(qk.session('o1', 's1'), session())
    fail = (path, method) => (path.endsWith('/rows/0/sets/1') && method === 'PUT' ? new ApiError(400, 'invalid_sets') : null)
    latency = (path) => (path.endsWith('/sets/2') ? 60_000 : 10)
    const tick = hook(() => useLogSet('o1', 's1'))
    tick.mutateAsync({ position: 0, setNumber: 1, input: { reps: -1 } }).catch(() => undefined); await pass(1)
    tick.mutateAsync({ position: 0, setNumber: 2, input: {} }).catch(() => undefined); await pass(100)
    expect(qc.getQueryData<Session>(qk.session('o1', 's1'))!.logs.map((l) => l.id)).toEqual(['pending-0-2', 'db-0-1'])
  })

  it('a set done before a swap stays with the exercise it was done in while its correction is on the way', async () => {
    const before = session()
    stored = [{ ...log(0, 1), exercise_id: 'the-old-one' }]
    qc.setQueryData(qk.session('o1', 's1'), { ...before, logs: stored })
    latency = () => 60_000
    const tick = hook(() => useLogSet('o1', 's1'))
    tick.mutateAsync({ position: 0, setNumber: 1, input: { reps: 4 } }).catch(() => undefined); await pass(1)
    tick.mutateAsync({ position: 0, setNumber: 2, input: {} }).catch(() => undefined); await pass(1)
    const shownLogs = qc.getQueryData<Session>(qk.session('o1', 's1'))!.logs
    expect(shownLogs.map((l) => [l.set_number, l.exercise_id])).toEqual([[1, 'the-old-one'], [2, before.snapshot.rows[0].exercise_id]])
  })

  it('a refused skip or block result takes back only its own sets', async () => {
    fail = (path) => (path.includes('skip-rest') || path.includes('/result') ? new ApiError(400, 'invalid_body') : null)
    latency = (path) => (path.endsWith('/sets/1') ? 60_000 : 10)
    const [adjust, result, tick] = [hook(() => useAdjustSession('o1', 's1')), hook(() => useBlockResult('o1', 's1')), hook(() => useLogSet('o1', 's1'))]
    result.mutateAsync({ group: 'A', positions: [5], input: { rounds: 3 } }).catch(() => undefined); await pass(1)
    adjust.mutateAsync({ kind: 'skip-rest', position: 0 }).catch(() => undefined); await pass(1)
    tick.mutateAsync({ position: 1, setNumber: 1, input: {} }).catch(() => undefined); await pass(1)
    expect(shown()).toEqual(['0:1', '0:2', '0:3', '1:1'])
    await pass(20_000)
    expect(shown()).toEqual(['1:1'])
    expect(qc.getQueryData<Session>(qk.session('o1', 's1'))!.block_results).toEqual({})
  })

  it('"Starta om passet": after the ticks, then the new session is there and the old one is gone', async () => {
    const tick = hook(() => useLogSet('o1', 's1'))
    const restart = hook(() => useRestartSession('o1'))
    qc.setQueryData(qk.assignments('o1'), [])
    tick.mutate({ position: 0, setNumber: 1, input: {} }); await pass(1)
    const started = restart.mutateAsync({ sessionId: 's1', wanted: () => true })
    await pass(100)
    expect((await started).id).toBe('s2')
    expect(sent).toEqual(['PUT /rows/0/sets/1', 'POST /restart'])
    expect(qc.getQueryData(qk.session('o1', 's1'))).toBeUndefined()
    expect(qc.getQueryData<Session>(qk.session('o1', 's2'))!.logs).toEqual([])
    expect(qc.getQueryState(qk.assignments('o1'))?.isInvalidated).toBe(true)
  })

  it.each([
    ['"Starta om passet"', () => hook(() => useRestartSession('o1'))],
    ['"Släng passet"', () => hook(() => useDiscardSession('o1'))],
  ])('%s taken back while the ticks before it are still on their way is never sent', async (_name, use) => {
    latency = (path) => (path.includes('/sets/') ? 3000 : 10)
    const tick = hook(() => useLogSet('o1', 's1'))
    const throwAway = use()
    let wanted = true
    tick.mutate({ position: 0, setNumber: 1, input: {} }); await pass(1)
    const ended = throwAway.mutateAsync({ sessionId: 's1', wanted: () => wanted }).then(() => 'gone', () => 'taken back')
    await pass(500)
    wanted = false
    tick.mutate({ position: 0, setNumber: 2, input: {} })
    await pass(10_000)
    expect(await ended).toBe('taken back')
    expect(sent).toEqual(['PUT /rows/0/sets/1', 'PUT /rows/0/sets/2'])
    expect(shown()).toEqual(['0:1', '0:2'])
  })
})
