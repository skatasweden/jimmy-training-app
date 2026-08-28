import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import i18n from '../../../locales'
import type { ProgramSummary } from '@/hooks/usePrograms'
import { ApiError } from '@/lib/api-client'

const programs: ProgramSummary[] = []
const created: unknown[] = []
let failWith: string | null = null
vi.mock('@/hooks/usePrograms', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/usePrograms')>()
  return { ...mod, usePrograms: () => ({ data: programs, isLoading: false, isError: false }) }
})
vi.mock('@/hooks/useAssignments', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useAssignments')>()
  return {
    ...mod,
    useCreateAssignment: () => ({
      isPending: false,
      mutateAsync: async (input: unknown) => {
        if (failWith) throw new ApiError(409, failWith)
        created.push(input)
        return { id: 'new' }
      },
    }),
  }
})

import { AssignForm } from './AssignForm'

const pr = (over: Partial<ProgramSummary>): ProgramSummary => ({
  id: 'p1', org_id: 'o1', slug: 'grund', name: 'Grund', description: null, category: null, schedule_mode: 'sequence', length_weeks: null, is_template: false, day_count: 4,
  visibility: 'private', cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '', ...over,
})

describe('AssignForm (slice 6)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); programs.length = 0; created.length = 0; failWith = null })

  it('pick a program, set date + note → POST body {program_id, athlete_user_id, start_date, notes}; already-followed programs are disabled', async () => {
    programs.push(pr({}), pr({ id: 'p2', name: 'Veckor', schedule_mode: 'weekly', length_weeks: 6 }))
    const onDone = vi.fn()
    render(<AssignForm orgId="o1" athleteUserId="u1" followedProgramIds={new Set(['p2'])} onDone={onDone} />)
    const submit = screen.getByRole('button', { name: 'Tilldela' }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    expect((screen.getByRole('option', { name: /Veckor/ }).querySelector('button') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Följer')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Grund/ }))
    fireEvent.change(screen.getByLabelText('Startdatum'), { target: { value: '2026-09-01' } })
    fireEvent.change(screen.getByLabelText('Anteckning till atleten'), { target: { value: ' Kör lugnt ' } })
    fireEvent.click(submit)
    await waitFor(() => expect(created).toHaveLength(1))
    expect(created[0]).toEqual({ program_id: 'p1', athlete_user_id: 'u1', start_date: '2026-09-01', notes: 'Kör lugnt' })
    expect(onDone).toHaveBeenCalled()
  })

  it('409 already_assigned → the calm sentence, no modal', async () => {
    programs.push(pr({}))
    failWith = 'already_assigned'
    render(<AssignForm orgId="o1" athleteUserId="u1" followedProgramIds={new Set()} onDone={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /Grund/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Tilldela' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Programmet är redan tilldelat.'))
  })
})
