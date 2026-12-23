import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import i18n from '../../../locales'
import { ApiError, NetworkError } from '@/lib/api-client'
import type { SessionListItem } from '@/hooks/useSessions'
import type { SkippedItem } from '@/hooks/useAssignments'

const rows: SessionListItem[] = []
const skippedRows: SkippedItem[] = []
const deletedRows: SessionListItem[] = []
const paging = { hasNextPage: false, isFetchingNextPage: false, isFetchNextPageError: false, error: null as unknown, fetchNextPage: vi.fn() }
const restore = vi.fn()
const endSession = vi.fn()
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'athlete' }) }))
vi.mock('@/hooks/useSessions', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useSessions')>()
  return {
    ...mod,
    useMySessionHistory: () => ({ data: { pages: [rows] }, isLoading: false, ...paging }),
    useDeletedSessions: () => ({ data: deletedRows }),
    useRestoreSession: () => ({ isPending: false, mutateAsync: restore }),
    // the switch sheet (useStartFlow)
    useSession: () => ({ data: undefined }),
    useEndSession: () => ({ mutateAsync: endSession, isPending: false }),
  }
})
vi.mock('@/hooks/usePlan', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/usePlan')>()
  return { ...mod, useMySkippedItems: () => ({ data: skippedRows, isLoading: false, isError: false }) }
})

import { HistoryPage } from './HistoryPage'

const item = (over: Partial<SessionListItem>): SessionListItem => ({
  id: 's1', org_id: 'o1', athlete_user_id: 'u1', assignment_id: 'a1', program_day_id: 'd1', plan_item_id: null, workout_id: 'w1', status: 'completed', started_at: '2026-08-18T10:00:00Z', completed_at: '2026-08-18T11:00:00Z',
  athlete_notes: null, rpe_session: null, corrects_session_id: null, is_test: false, workout: { id: 'w1', name: 'Pass A', slug: 'a', description: null, est_duration_min: null },
  day: { id: 'd1', label: 'Dag 1 — Ben', notes: null, sequence_index: 1, week_number: null, weekday: null, is_optional: false, plan_item_id: null, plan_position: null }, program: { id: 'p1', name: 'Grund', schedule_mode: 'sequence' },
  summary: { rows_total: 6, rows_logged: 6, done: 4, adjusted: 1, skipped: 1 }, athlete: { user_id: 'u1', display_name: 'Alva' }, created_at: '', updated_at: '', ...over,
})

const skippedItem = (over: Partial<SkippedItem> = {}): SkippedItem => ({
  id: 'k1', position: 5, status: 'skipped', source: 'program', program_day_id: null,
  workout: { id: 'w5', name: 'Träning 5', est_duration_min: 40, exercise_count: 4, deleted: false, cover_url: null },
  label: null, notes: null, is_optional: false, scheduled_date: '2026-08-19', scheduled_date_overridden: false,
  skip_note: 'Sjuk', session_id: null, status_changed_at: '2026-08-19T09:00:00Z',
  assignment_id: 'a1', program: { id: 'p1', name: 'Grund' }, ...over,
})

describe('HistoryPage (slice 7)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); rows.length = 0; skippedRows.length = 0; deletedRows.length = 0
    Object.assign(paging, { hasNextPage: false, isFetchNextPageError: false, error: null })
    paging.fetchNextPage.mockReset(); restore.mockReset(); endSession.mockReset()
  })

  it('empty → the calm sentence', () => {
    render(<MemoryRouter><HistoryPage /></MemoryRouter>)
    expect(screen.getByText('Inga pass ännu. Starta ditt första från Idag.')).toBeTruthy()
  })

  it('rows: title · date · "5 av 6 klara"; abandoned/in-progress badges; in-progress links to the session, others to the record', () => {
    rows.push(item({}))
    rows.push(item({ id: 's2', status: 'abandoned', completed_at: null, day: null, program: null, summary: { rows_total: 3, rows_logged: 1, done: 1, adjusted: 0, skipped: 0 } }))
    rows.push(item({ id: 's3', status: 'in_progress', completed_at: null }))
    render(<MemoryRouter><HistoryPage /></MemoryRouter>)
    const list = screen.getAllByTestId('history-row')
    expect(list).toHaveLength(3)
    expect(screen.getAllByText('Dag 1 — Ben')).toHaveLength(2)
    expect(screen.getByText('Pass A')).toBeTruthy() // the ad hoc/abandoned one falls back to the workout name
    expect(screen.getAllByText('5 av 6 klara')).toHaveLength(2)
    expect(screen.getByText('1 av 3 klara')).toBeTruthy()
    expect(screen.getByText('Ej klart')).toBeTruthy()
    expect(screen.getByText('Pågående')).toBeTruthy()
    const links = screen.getAllByRole('link')
    expect(links[0].getAttribute('href')).toBe('/o/o1/train/history/s1')
    expect(links[2].getAttribute('href')).toBe('/o/o1/train/session/s3')
  })

  it('merges a skipped plan item into the timeline by timestamp, as a quiet unlinked row', () => {
    rows.push(item({})) // started_at 2026-08-18T10:00:00Z
    skippedRows.push(skippedItem({})) // status_changed_at 2026-08-19T09:00:00Z — newer, sorts first
    render(<MemoryRouter><HistoryPage /></MemoryRouter>)
    const sessionRow = screen.getByTestId('history-row')
    const skippedRow = screen.getByTestId('skipped-row')
    expect(screen.getByText('Hoppade över · Träning 5')).toBeTruthy()
    expect(within(skippedRow).getByTestId('skip-note').textContent).toBe('Sjuk') // the reason, on its own line
    expect(within(skippedRow).queryByRole('link')).toBeNull() // never a session, never a link
    const items = screen.getAllByRole('listitem')
    expect(items.indexOf(skippedRow)).toBeLessThan(items.indexOf(sessionRow)) // chronological: newer skip above the older session
  })
  it('older sessions: "Visa fler" under a full page; skipped items only down to the oldest session shown', () => {
    rows.push(item({}))
    skippedRows.push(skippedItem({}), skippedItem({ id: 'k2', skip_note: 'Resa', status_changed_at: '2026-08-01T09:00:00Z' }))
    paging.hasNextPage = true
    const { unmount } = render(<MemoryRouter><HistoryPage /></MemoryRouter>)
    expect(screen.getAllByTestId('skipped-row')).toHaveLength(1) // the one from 1 aug waits for the sessions around it
    fireEvent.click(screen.getByRole('button', { name: 'Visa fler' }))
    expect(paging.fetchNextPage).toHaveBeenCalledTimes(1)
    unmount()
    paging.hasNextPage = false
    render(<MemoryRouter><HistoryPage /></MemoryRouter>)
    expect(screen.queryByRole('button', { name: 'Visa fler' })).toBeNull()
    expect(screen.getAllByTestId('skipped-row')).toHaveLength(2)
  })

  it('the next page failed: the list stays, the reason stands by the button', () => {
    rows.push(item({}))
    Object.assign(paging, { hasNextPage: true, isFetchNextPageError: true, error: new NetworkError(new TypeError('x')) })
    render(<MemoryRouter><HistoryPage /></MemoryRouter>)
    expect(screen.getAllByTestId('history-row')).toHaveLength(1)
    expect(screen.getByRole('alert').textContent).toBe('Ingen anslutning — försök igen.')
    expect(screen.getByRole('button', { name: 'Visa fler' })).toBeTruthy()
  })
})

/** "Ångra" and "Återställ" never fail in silence, and an unfinished session comes back to be continued (bugs 26, 27). */
describe('HistoryPage: bringing a deleted session back', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv'); rows.length = 0; skippedRows.length = 0; deletedRows.length = 0
    restore.mockReset(); endSession.mockReset()
  })
  function Probe() { const l = useLocation(); return <div data-testid="loc" data-state={JSON.stringify(l.state)}>{l.pathname}</div> }
  const open = (state: unknown = null) => render(<MemoryRouter initialEntries={[{ pathname: '/o/o1/train/history', state }]}><Probe /><HistoryPage /></MemoryRouter>)
  const at = () => screen.getByTestId('loc').textContent
  const showDeleted = () => fireEvent.click(screen.getByRole('button', { name: 'Raderade pass' }))
  const busy = new ApiError(409, 'session_in_progress', { error: 'session_in_progress', session_id: 's9' })

  it('a finished session comes back in the list', async () => {
    restore.mockResolvedValue({ id: 's1', status: 'completed' })
    open({ deletedSessionId: 's1' })
    fireEvent.click(screen.getByRole('button', { name: 'Ångra' }))
    await waitFor(() => expect(screen.queryByTestId('undo-delete')).toBeNull())
    expect(restore).toHaveBeenCalledWith('s1')
    expect(at()).toBe('/o/o1/train/history')
  })

  it('a session that was thrown away opens again, to be continued', async () => {
    deletedRows.push(item({ id: 's4', status: 'abandoned' }))
    restore.mockResolvedValue({ id: 's4', status: 'in_progress' })
    open()
    showDeleted()
    fireEvent.click(screen.getByRole('button', { name: 'Återställ' }))
    await waitFor(() => expect(at()).toBe('/o/o1/train/session/s4'))
  })

  it('undoing the delete of an unfinished one opens it too, and "Ångra" is gone when you come back', async () => {
    restore.mockResolvedValue({ id: 's4', status: 'in_progress' })
    open({ deletedSessionId: 's4', unfinished: true })
    fireEvent.click(screen.getByRole('button', { name: 'Ångra' }))
    await waitFor(() => expect(at()).toBe('/o/o1/train/session/s4'))
    expect(screen.queryByTestId('undo-delete')).toBeNull()
  })

  it('another session is going: asks what to do with it, then brings this one back', async () => {
    deletedRows.push(item({ id: 's4', status: 'abandoned' }))
    restore.mockRejectedValueOnce(busy).mockResolvedValueOnce({ id: 's4', status: 'in_progress' })
    open()
    showDeleted()
    fireEvent.click(screen.getByRole('button', { name: 'Återställ' }))
    expect(await screen.findByText('Du har ett pass igång')).toBeTruthy()
    expect(at()).toBe('/o/o1/train/history')
    fireEvent.click(screen.getByTestId('switch-finish'))
    await waitFor(() => expect(at()).toBe('/o/o1/train/session/s4'))
    expect(endSession).toHaveBeenCalledWith({ sessionId: 's9', how: 'finish' })
  })

  it('a refusal is said in words, by the session it belongs to', async () => {
    deletedRows.push(item({ id: 's4', status: 'abandoned' }), item({ id: 's5' }))
    restore.mockRejectedValueOnce(new ApiError(409, 'session_in_progress'))
    open()
    showDeleted()
    const [first, second] = screen.getAllByTestId('deleted-row')
    fireEvent.click(within(first!).getByRole('button', { name: 'Återställ' }))
    await waitFor(() => expect(within(first!).getByRole('alert').textContent).toBe('Du har redan ett pågående pass.'))
    restore.mockRejectedValueOnce(new ApiError(409, 'session_replaced'))
    fireEvent.click(within(second!).getByRole('button', { name: 'Återställ' }))
    await waitFor(() => expect(within(second!).getByRole('alert').textContent).toBe('Det går inte längre.'))
    expect(within(first!).queryByRole('alert')).toBeNull()
  })

  it('"Ångra" that fails says so and stays', async () => {
    restore.mockRejectedValue(new NetworkError(new TypeError('x')))
    open({ deletedSessionId: 's1' })
    fireEvent.click(screen.getByRole('button', { name: 'Ångra' }))
    await waitFor(() => expect(within(screen.getByTestId('undo-delete')).getByRole('alert').textContent).toBe('Ingen anslutning — försök igen.'))
  })
})
