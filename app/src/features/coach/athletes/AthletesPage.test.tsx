import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { Member } from '@/hooks/useMembers'
import type { Assignment, Plan } from '@/hooks/useAssignments'

const members: Member[] = []
const open: Assignment[] = []
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'owner' }) }))
vi.mock('@/hooks/useMembers', () => ({ useMembers: () => ({ data: members, isLoading: false, isError: false }) }))
vi.mock('@/hooks/useAssignments', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useAssignments')>()
  return { ...mod, useAssignments: () => ({ data: open, isLoading: false, isError: false }) }
})

import { AthletesPage } from './AthletesPage'

const pl = (over: Partial<Plan> = {}): Plan => ({
  mode: 'sequence', phase: 'active', plan_version: 1, next: null, today: [], upcoming: [], optional: [], finished: [],
  done_count: 2, skipped_count: 0, total_required: 12, next_date: null, ...over,
})
const asg = (over: Partial<Assignment>): Assignment => ({
  id: 'a1', org_id: 'o1', program_id: 'p1', athlete_user_id: 'u1', assigned_by: 'c', status: 'active', start_date: '2026-08-19', plan_version: 1, notes: null, ended_at: null,
  created_at: '', updated_at: '', program: { id: 'p1', name: 'Grund', slug: 'grund', schedule_mode: 'sequence', length_weeks: null, deleted: false, cover_url: null }, athlete: { user_id: 'u1', display_name: 'Alva' },
  plan: pl(), ...over,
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
    open.push(asg({}), asg({ id: 'a2', athlete_user_id: 'u2', status: 'paused', program: { id: 'p2', name: 'Veckor', slug: 'v', schedule_mode: 'weekly', length_weeks: 6, deleted: false, cover_url: null }, plan: pl({ mode: 'weekly', done_count: 2, total_required: 6 }) }))
    render(<MemoryRouter><AthletesPage /></MemoryRouter>)
    expect(screen.getByText('3 medlemmar')).toBeTruthy()
    const names = screen.getAllByRole('link', { name: /Alva|Bo|Jimmy/ }).map((l) => l.textContent)
    expect(names).toEqual(['Alva', 'Bo', 'Jimmy'])
    expect(screen.getByText('Atlet · Grund · 2 av 12 klara')).toBeTruthy()
    expect(screen.getByText('Atlet · Veckor · 2 av 6 klara')).toBeTruthy()
    expect(screen.getByText('Ägare · Inget program')).toBeTruthy()
    expect(screen.getByText('Pausat')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Alva' }).getAttribute('href')).toBe('/o/o1/coach/athletes/u1')
  })
})
