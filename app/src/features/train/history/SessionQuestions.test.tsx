import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { AbilityQuestion } from '@/hooks/useAbilityTests'

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Fia', slug: 'u-x', is_personal: true }, role: 'owner' }) }))
const answer = vi.fn()
const questions: { data: AbilityQuestion[] } = { data: [] }
vi.mock('@/hooks/useAbilityTests', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useAbilityTests')>()),
  useSessionQuestions: () => questions,
  useOpenQuestions: () => questions,
  useAnswerQuestion: () => ({ mutateAsync: answer, isPending: false }),
}))

import { OpenQuestionsCard, SessionQuestions } from './SessionQuestions'

const q = (over: Partial<AbilityQuestion>): AbilityQuestion => ({
  session_id: 's1', exercise: { id: 'e1', name: 'Knäböj' }, kind: 'over', logged: { weight_kg: 110, reps: 5, set_number: 1, position: 1 },
  planned: { weight_kg: 100, reps: 5 }, estimate_kg: 128.5, current_kg: 115, suggested_kg: 128.5, streak: 0, options: ['update', 'correct', 'keep'], message: '', ...over,
})

describe('SessionQuestions — the questions after a session', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    answer.mockReset()
  })

  it('over: says what the session points to; Uppdatera shows the kilos (adjustable) and saves them', async () => {
    questions.data = [q({})]
    answer.mockResolvedValue({ answer: 'update', one_rm_kg: 125, advice: null })
    render(<MemoryRouter><SessionQuestions orgId="o1" sessionId="s1" onCorrect={() => {}} /></MemoryRouter>)
    const card = within(screen.getByTestId('question-card'))
    expect(card.getByText('Passet tyder på att ditt max i Knäböj är ungefär 128,5 kg (nu 115 kg). Uppdatera?')).toBeTruthy()
    expect(card.getByRole('button', { name: 'Behåll 115 kg' })).toBeTruthy()
    fireEvent.click(card.getByRole('button', { name: 'Uppdatera' }))
    const field = card.getByLabelText('Ditt max') as HTMLInputElement
    expect(field.value).toBe('128,5')
    fireEvent.change(field, { target: { value: '125' } })
    fireEvent.click(card.getByRole('button', { name: 'Spara' }))
    await waitFor(() => expect(answer).toHaveBeenCalledWith({ sessionId: 's1', exerciseId: 'e1', answer: 'update', value: 125 }))
    expect((await screen.findByTestId('question-answered')).textContent).toMatch(/Ditt max i Knäböj är nu 125 kg/)
  })

  it('under: calm wording (never "svagare"), "Bara en tung dag" first, only the offered options; "Jag har ont" gives the advice', async () => {
    questions.data = [q({ kind: 'under', logged: { weight_kg: 80, reps: 5, set_number: 1, position: 1 }, options: ['heavy_day', 'correct', 'pain'] })]
    answer.mockResolvedValue({ answer: 'pain', one_rm_kg: null, advice: 'see_care' })
    render(<MemoryRouter><SessionQuestions orgId="o1" sessionId="s1" onCorrect={() => {}} /></MemoryRouter>)
    const card = within(screen.getByTestId('question-card'))
    expect(card.getByText('Tyngre än vanligt idag? Planen var 100 kg, du loggade 80 kg.')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/svag/i)
    const buttons = card.getAllByRole('button').map((b) => b.textContent)
    // the offered answers, then "Hoppa över frågan" — always there, never one of the pills
    expect(buttons).toEqual(['Bara en tung dag', 'Rätta setet', 'Jag har ont', 'Hoppa över frågan'])
    fireEvent.click(card.getByRole('button', { name: 'Jag har ont' }))
    await waitFor(() => expect(answer).toHaveBeenCalledWith({ sessionId: 's1', exerciseId: 'e1', answer: 'pain' }))
    expect((await screen.findByTestId('question-answered')).textContent).toMatch(/fysioterapeut eller läkare\. Inget ändras\./)
  })

  it('"Hoppa över frågan" closes the question and changes nothing', async () => {
    questions.data = [q({ kind: 'under', logged: { weight_kg: 80, reps: 5, set_number: 1, position: 1 }, options: ['heavy_day', 'correct', 'pain'] })]
    answer.mockResolvedValue({ answer: 'skip', one_rm_kg: null, advice: null })
    render(<MemoryRouter><SessionQuestions orgId="o1" sessionId="s1" onCorrect={() => {}} /></MemoryRouter>)
    fireEvent.click(within(screen.getByTestId('question-card')).getByRole('button', { name: 'Hoppa över frågan' }))
    await waitFor(() => expect(answer).toHaveBeenCalledWith({ sessionId: 's1', exerciseId: 'e1', answer: 'skip' }))
    expect((await screen.findByTestId('question-answered')).textContent).toMatch(/Inget ändras\./)
  })

  it('"Sänk förmågan" shows only when offered and asks for the kilos; "Rätta setet" opens the correction', async () => {
    questions.data = [q({ kind: 'under', options: ['heavy_day', 'correct', 'lower', 'pain'], suggested_kg: 105 })]
    answer.mockResolvedValue({ answer: 'correct', one_rm_kg: null, advice: null })
    const onCorrect = vi.fn()
    render(<MemoryRouter><SessionQuestions orgId="o1" sessionId="s1" onCorrect={onCorrect} /></MemoryRouter>)
    const card = within(screen.getByTestId('question-card'))
    fireEvent.click(card.getByRole('button', { name: 'Sänk förmågan' }))
    expect((card.getByLabelText('Ditt max') as HTMLInputElement).value).toBe('105')
    fireEvent.click(card.getByRole('button', { name: 'Avbryt' }))
    fireEvent.click(card.getByRole('button', { name: 'Rätta setet' }))
    await waitFor(() => expect(onCorrect).toHaveBeenCalled())
    expect(answer).toHaveBeenCalledWith({ sessionId: 's1', exerciseId: 'e1', answer: 'correct' })
  })

  it('Idag: a card when the last week left questions, linking to the session', () => {
    questions.data = [q({}), q({ exercise: { id: 'e2', name: 'Marklyft' } })]
    render(<MemoryRouter><OpenQuestionsCard orgId="o1" /></MemoryRouter>)
    const card = within(screen.getByTestId('open-questions'))
    expect(card.getByText(/väckte 2 frågor/)).toBeTruthy()
    expect(card.getByRole('link', { name: 'Svara · Knäböj, Marklyft' }).getAttribute('href')).toBe('/o/o1/train/history/s1')
  })
})
