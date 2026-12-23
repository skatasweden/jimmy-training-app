import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import i18n from '../../../locales'
import { ApiError } from '@/lib/api-client'
import type { Session } from '@/hooks/useSessions'

const workout = { id: 'w1', name: 'Ben', slug: 'ben', description: null, est_duration_min: null }
const session = {
  id: 's1', org_id: 'o1', workout_id: null, status: 'abandoned', started_at: '2026-12-20T08:00:00Z', rpe_session: null, corrects_session_id: null, is_test: false, workout, day: null, program: null,
  summary: { rows_total: 0, rows_logged: 0, done: 0, adjusted: 0, skipped: 0 }, snapshot: { workout, rows: [], day: null, program: null, abilities: null }, logs: [], progress: [], post: null, media: [], athlete_notes: null,
} as unknown as Session
const del = vi.fn()
const restore = vi.fn()
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1' }) }))
vi.mock('@/hooks/useSessions', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSession: () => ({ data: session, isLoading: false }),
  useCorrectSession: () => ({ mutateAsync: vi.fn() }),
  useDeleteSession: () => ({ mutateAsync: del, isPending: false }),
  useRestoreSession: () => ({ mutateAsync: restore, isPending: false }),
}))

import { SessionRecordPage } from './SessionRecordPage'

function Probe() { const l = useLocation(); return <><div data-testid="loc">{l.pathname}</div><div data-testid="state">{JSON.stringify(l.state)}</div></> }
const open = () => render(
  <MemoryRouter initialEntries={['/o/o1/train/history/s1']}>
    <Routes>
      <Route path="/o/:orgId/train/history/:sessionId" element={<SessionRecordPage />} />
      <Route path="*" element={<Probe />} />
    </Routes>
  </MemoryRouter>,
)

describe('SessionRecordPage: a session that was never finished (bug 27)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); del.mockReset().mockResolvedValue({ id: 's1' }); restore.mockReset() })

  it('can be continued: it is in progress again and opens', async () => {
    restore.mockResolvedValue({ id: 's1', status: 'in_progress' })
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Fortsätt passet' }))
    await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe('/o/o1/train/session/s1'))
    expect(restore).toHaveBeenCalledWith('s1')
  })

  it('a refusal is said in words', async () => {
    restore.mockRejectedValue(new ApiError(409, 'session_in_progress'))
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Fortsätt passet' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Du har redan ett pågående pass.'))
  })

  it('deleting it goes to Historik with "Ångra", which knows whether the session was unfinished (it then opens again)', async () => {
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Radera passet' }))
    fireEvent.click(screen.getByRole('button', { name: 'Radera' }))
    await waitFor(() => expect(JSON.parse(screen.getByTestId('state').textContent!)).toEqual({ deletedSessionId: 's1', unfinished: true }))
    expect(del).toHaveBeenCalledWith('s1')
  })
})
