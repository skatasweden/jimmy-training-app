import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../../../locales'
import type { Exercise } from '@/hooks/useExercises'

const exercise: Exercise = {
  id: 'e1', org_id: null, slug: 'knaboj', name: 'Knäböj', name_en: null, translations: {}, description: 'Djup, hälarna i golvet.', movement_pattern: 'squat',
  primary_muscles: [], secondary_muscles: [], equipment: ['barbell'], load_type: 'weight', video_url: null, media: { image: null, video: null },
  code: null, created_by: 'u-jimmy', created_at: '', updated_at: '',
}
let userId = 'u-erik'
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Erik', is_personal: true }, role: 'owner' }) }))
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ user: { id: userId } }) }))
vi.mock('@/hooks/useExercises', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useExercises')>()
  const idle = { mutateAsync: vi.fn(), isPending: false }
  return {
    ...mod,
    useExercise: () => ({ data: exercise, isLoading: false, isError: false }),
    useExerciseMediaUrls: () => ({ data: undefined }),
    useCreateExercise: () => idle, useUpdateExercise: () => idle, useDeleteExercise: () => idle, useUploadExerciseMedia: () => idle, useRemoveExerciseMedia: () => idle,
  }
})

import { ExerciseEditorPage } from './ExerciseEditorPage'

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/o/o1/train/build/exercises/e1']}>
      <Routes>
        <Route path="/o/o1/train/build/exercises/:exerciseId" element={<ExerciseEditorPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('ExerciseEditorPage — the shared exercise list', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv') })

  it("somebody else's exercise is read-only: the note, the facts, no form and no delete", () => {
    userId = 'u-erik'
    renderPage()
    expect(screen.getByRole('heading', { name: 'Knäböj' })).toBeTruthy()
    expect(screen.getByTestId('shared-note').textContent).toContain('bara den som lade till den kan ändra den')
    expect(screen.getByText('Djup, hälarna i golvet.')).toBeTruthy()
    expect(screen.queryByLabelText('Namn')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ta bort' })).toBeNull()
  })

  it('the exercise you added yourself opens in the editor', () => {
    userId = 'u-jimmy'
    renderPage()
    expect((screen.getByLabelText('Namn') as HTMLInputElement).value).toBe('Knäböj')
    expect(screen.queryByTestId('shared-note')).toBeNull()
  })
})
