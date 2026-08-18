import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import i18n from '../../../locales'
import { ApiError } from '@/lib/api-client'
import { ExerciseForm, toExerciseInput, valuesFromExercise } from './ExerciseForm'

describe('ExerciseForm (slice 3)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv') })

  it('maps values → API body: trims, splits tags, empties become null, chips carried', () => {
    const v = valuesFromExercise(null)
    v.name = '  Marklyft '
    v.primary_muscles = 'hamstrings, glutes,, '
    v.equipment = ['barbell']
    v.load_type = 'weight'
    expect(toExerciseInput(v)).toEqual({
      name: 'Marklyft', name_en: null, description: null, movement_pattern: 'other', load_type: 'weight',
      equipment: ['barbell'], primary_muscles: ['hamstrings', 'glutes'], secondary_muscles: [], video_url: null,
    })
  })

  it('submits the shaped input; movement/load/equipment chips toggle', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    render(<ExerciseForm initial={valuesFromExercise(null)} submitLabel="Skapa övning" onSubmit={onSubmit} pending={false} />)
    fireEvent.change(screen.getByLabelText('Namn'), { target: { value: 'Knäböj' } })
    fireEvent.click(screen.getByRole('group', { name: 'Rörelsemönster' }).querySelector('button')!) // squat = first chip
    fireEvent.click(screen.getByRole('button', { name: 'Tid' }))
    fireEvent.click(screen.getByRole('button', { name: 'Skivstång' }))
    fireEvent.click(screen.getByRole('button', { name: 'Låda' }))
    fireEvent.click(screen.getByRole('button', { name: 'Skivstång' })) // toggles off again
    fireEvent.change(screen.getByLabelText('Videolänk'), { target: { value: 'https://youtu.be/x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Skapa övning' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0]![0]).toEqual({
      name: 'Knäböj', name_en: null, description: null, movement_pattern: 'squat', load_type: 'time',
      equipment: ['box'], primary_muscles: [], secondary_muscles: [], video_url: 'https://youtu.be/x',
    })
  })

  it('an empty name never reaches the API; server field errors land on the right field', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new ApiError(400, 'invalid_video_url'))
    render(<ExerciseForm initial={valuesFromExercise(null)} submitLabel="Skapa övning" onSubmit={onSubmit} pending={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Skapa övning' }))
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('Skriv ett namn')
    fireEvent.change(screen.getByLabelText('Namn'), { target: { value: 'X' } })
    fireEvent.click(screen.getByRole('button', { name: 'Skapa övning' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('https://'))
  })
})
