import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { Member } from '@/hooks/useMembers'
import type { Assignment } from '@/hooks/useAssignments'

const members: Member[] = []
const open: Assignment[] = []
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'owner' }) }))
vi.mock('@/hooks/useMembers', () => ({ useMembers: () => ({ data: members, isLoading: false, isError: false }) }))
vi.mock('@/hooks/useAssignments', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useAssignments')>()
  return { ...mod, useAssignments: () => ({ data: open, isLoading: false, isError: false }) }
})

import { AthletesPage } from './AthletesPage'

const asg = (over: Partial<Assignment>): Assignment => ({
  id: 'a1', org_id: 'o1', program_id: 'p1', athlete_user_id: 'u1', assigned_by: 'c', status: 'active', start_date: '2026-08-19', cursor_sequence_index: 2, notes: null, ended_at: null,
  created_at: '', updated_at: '', program: { id: 'p1', name: 'Grund', slug: 'grund', schedule_mode: 'sequence', length_weeks: null, deleted: false, cover_url: null }, athlete: { user_id: 'u1', display_name: 'Alva' },
  schedule: { mode: 'sequence', phase: 'active', next: null, next_date: null, today: [], progress: { done: 2, total: 12 }, week: null, weekday: null, cursor: 2 }, ...over,
})

describe('AthletesPage (slice 6)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); members.length = 0; open.length = 0 })

  it('empty org: one calm sentence', () => {
    render(<MemoryRouter><AthletesPage /></MemoryRouter>)
    expect(screen.getByText(/Inga medlemmar ännu/)).toBeTruthy()
  })

  it('rows: athletes first, program + position or "Inget program", paused badge, link to the athlete page', () => {
    members.push(
      { user_id: 'own', role: 'owner', display_name: 'Jimmy', email: null, created_at: '' },
      { user_id: 'u1', role: 'athlete', display_name: 'Alva', email: null, created_at: '' },
      { user_id: 'u2', role: 'athlete', display_name: 'Bo', email: null, created_at: '' },
    )
    open.push(asg({}), asg({ id: 'a2', athlete_user_id: 'u2', status: 'paused', program: { id: 'p2', name: 'Veckor', slug: 'v', schedule_mode: 'weekly', length_weeks: 6, deleted: false, cover_url: null }, schedule: { mode: 'weekly', phase: 'active', next: null, next_date: null, today: [], progress: { done: 2, total: 6 }, week: 2, weekday: 3, cursor: null } }))
    render(<MemoryRouter><AthletesPage /></MemoryRouter>)
    expect(screen.getByText('3 medlemmar')).toBeTruthy()
    const names = screen.getAllByRole('link', { name: /Alva|Bo|Jimmy/ }).map((l) => l.textContent)
    expect(names).toEqual(['Alva', 'Bo', 'Jimmy'])
    expect(screen.getByText('Atlet · Grund · Dag 3 av 12')).toBeTruthy()
    expect(screen.getByText('Atlet · Veckor · Vecka 2 av 6')).toBeTruthy()
    expect(screen.getByText('Ägare · Inget program')).toBeTruthy()
    expect(screen.getByText('Pausat')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Alva' }).getAttribute('href')).toBe('/o/o1/coach/athletes/u1')
  })
})
