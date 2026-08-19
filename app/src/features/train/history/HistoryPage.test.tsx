import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { SessionListItem } from '@/hooks/useSessions'

const rows: SessionListItem[] = []
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'athlete' }) }))
vi.mock('@/hooks/useSessions', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useSessions')>()
  return { ...mod, useMySessions: () => ({ data: rows, isLoading: false, isError: false }) }
})

import { HistoryPage } from './HistoryPage'

const item = (over: Partial<SessionListItem>): SessionListItem => ({
  id: 's1', org_id: 'o1', athlete_user_id: 'u1', assignment_id: 'a1', program_day_id: 'd1', workout_id: 'w1', status: 'completed', started_at: '2026-08-18T10:00:00Z', completed_at: '2026-08-18T11:00:00Z',
  athlete_notes: null, rpe_session: null, corrects_session_id: null, workout: { id: 'w1', name: 'Pass A', slug: 'a', description: null, est_duration_min: null },
  day: { id: 'd1', label: 'Dag 1 — Ben', notes: null, sequence_index: 1, week_number: null, weekday: null, is_optional: false }, program: { id: 'p1', name: 'Grund', schedule_mode: 'sequence' },
  summary: { rows_total: 6, rows_logged: 6, done: 4, adjusted: 1, skipped: 1 }, athlete: { user_id: 'u1', display_name: 'Alva' }, created_at: '', updated_at: '', ...over,
})

describe('HistoryPage (slice 7)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); rows.length = 0 })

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
    expect(screen.getByText('Avbrutet')).toBeTruthy()
    expect(screen.getByText('Pågående')).toBeTruthy()
    const links = screen.getAllByRole('link')
    expect(links[0].getAttribute('href')).toBe('/o/o1/train/history/s1')
    expect(links[2].getAttribute('href')).toBe('/o/o1/train/session/s3')
  })
})
