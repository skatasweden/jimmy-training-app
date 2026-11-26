import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { Plan, PlanItem } from '@/hooks/useAssignments'

const reordered: unknown[] = []
const skipped: unknown[] = []
const finished: unknown[] = []
vi.mock('@/hooks/usePlan', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/usePlan')>()
  return {
    ...mod,
    useReorderPlan: () => ({ isPending: false, mutateAsync: async (p: unknown) => { reordered.push(p); return {} } }),
    useSkipPlanItem: () => ({ isPending: false, mutateAsync: async (p: unknown) => { skipped.push(p); return {} } }),
    useCompletePlanItem: () => ({ isPending: false, mutateAsync: async (p: unknown) => { finished.push(p); return {} } }),
    useRemovePlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
    useMovePlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
    useAddPlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
  }
})

import { PlanList } from './PlanList'

const item = (id: string, position: number, over: Partial<PlanItem> = {}): PlanItem => ({
  id, position, status: 'planned', source: 'program', program_day_id: null,
  workout: { id: `w-${id}`, name: `Pass ${id.toUpperCase()}`, est_duration_min: 45, exercise_count: 3, deleted: false, cover_url: null },
  label: null, notes: null, is_optional: false, scheduled_date: null, scheduled_date_overridden: false,
  skip_note: null, session_id: null, status_changed_at: null, ...over,
})
const plan = (over: Partial<Plan> = {}): Plan => ({
  mode: 'sequence', phase: 'active', plan_version: 5,
  next: item('a', 3),
  today: [item('a', 3)],
  upcoming: [item('b', 4), item('c', 5)],
  optional: [item('opt', 6, { is_optional: true })],
  optional_now: [item('opt', 6, { is_optional: true })],
  finished: [
    item('sk', 2, { status: 'skipped', skip_note: 'Sjuk', status_changed_at: '2026-08-21T10:00:00Z' }),
    item('dn', 1, { status: 'done', session_id: 's9', status_changed_at: '2026-08-20T10:00:00Z' }),
  ],
  done_count: 1, skipped_count: 1, total_required: 5, next_date: null, ...over,
})

function renderList(p: Plan, canEdit = true) {
  return render(
    <MemoryRouter>
      <PlanList orgId="o1" assignmentId="a1" plan={p} canEdit={canEdit} onStart={() => undefined} sessionHref={(id) => `/o/o1/train/history/${id}`} />
    </MemoryRouter>,
  )
}

describe('PlanList (shared athlete/coach plan view)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    reordered.length = 0; skipped.length = 0; finished.length = 0
  })

  it('groups: Klara collapsed (✓ / hoppade över + reason, done links to its session), Nästa, Kommande, Valfria', () => {
    renderList(plan())
    // collapsed by default — expand
    fireEvent.click(screen.getByRole('button', { name: /Klara \(2\)/ }))
    const done = screen.getByTestId('finished-dn')
    expect(within(done).getByRole('link').getAttribute('href')).toBe('/o/o1/train/history/s9')
    const sk = screen.getByTestId('finished-sk')
    expect(within(sk).getByText(/Hoppade över/)).toBeTruthy()
    expect(within(sk).getByText(/Sjuk/)).toBeTruthy()
    expect(screen.getByText('Nästa')).toBeTruthy()
    expect(screen.getByText('Pass A')).toBeTruthy()
    expect(screen.getByText('Kommande')).toBeTruthy()
    expect(screen.getByText('Valfritt när som helst')).toBeTruthy()
    expect(screen.getByText('Pass OPT')).toBeTruthy()
  })

  it('Ändra toggles the sortable list over ALL planned items; ↑/↓ fires the reorder with the full planned id list + plan_version', async () => {
    renderList(plan())
    fireEvent.click(screen.getByRole('button', { name: 'Ändra' }))
    const rows = screen.getByTestId('plan-sortable')
    const first = within(rows).getAllByRole('listitem')[0]
    fireEvent.click(within(first).getByRole('button', { name: 'Flytta ner' }))
    expect(reordered).toEqual([{ item_ids: ['b', 'a', 'c', 'opt'], plan_version: 5 }])
  })

  it('a row tap opens the inline panel; Hoppa över goes through the reason panel; Gjort utanför appen calls done', async () => {
    renderList(plan())
    fireEvent.click(screen.getByRole('button', { name: /Pass B/ }))
    const panel = screen.getByTestId('plan-item-panel')
    fireEvent.click(within(panel).getByRole('button', { name: 'Gjort utanför appen' }))
    await screen.findByText('Kommande') // panel action resolved
    expect(finished).toEqual([{ itemId: 'b' }])
    fireEvent.click(screen.getByRole('button', { name: /Pass C/ }))
    fireEvent.click(within(screen.getByTestId('plan-item-panel')).getByRole('button', { name: 'Hoppa över' }))
    const skipPanel = screen.getByTestId('skip-panel')
    fireEvent.click(within(skipPanel).getByRole('button', { name: 'Sjuk' }))
    fireEvent.click(within(skipPanel).getByRole('button', { name: 'Hoppa över' }))
    await screen.findByText('Kommande')
    expect(skipped).toEqual([{ itemId: 'c', reason: 'Sjuk' }])
  })
})
