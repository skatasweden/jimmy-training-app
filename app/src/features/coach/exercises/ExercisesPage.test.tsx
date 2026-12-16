import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { Exercise } from '@/hooks/useExercises'

const items: Exercise[] = []
const lastFilters: { value: unknown } = { value: null }
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'owner' }) }))
vi.mock('@/hooks/useExercises', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useExercises')>()
  return {
    ...mod,
    useExercises: (_orgId: string, filters: unknown) => {
      lastFilters.value = filters
      return { data: items, isLoading: false, isError: false }
    },
  }
})

import { ExercisesPage } from './ExercisesPage'

const ex = (over: Partial<Exercise>): Exercise => ({
  id: 'e1', org_id: 'o1', slug: 'knaboj', name: 'Knäböj', name_en: null, translations: {}, description: null, movement_pattern: 'squat',
  primary_muscles: [], secondary_muscles: [], equipment: ['barbell'], load_type: 'weight', video_url: null,
  media: { image: null, video: null }, code: null, created_by: null, created_at: '', updated_at: '', ...over,
})

function renderPage() {
  return render(<MemoryRouter initialEntries={['/o/o1/coach/exercises']}><ExercisesPage /></MemoryRouter>)
}

describe('ExercisesPage (slice 3)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); items.length = 0; lastFilters.value = null })

  it('empty library: one calm sentence + ONE primary "Ny övning" (the header action steps aside)', () => {
    renderPage()
    expect(screen.getByText('Inga övningar ännu. Lägg till den första så kan alla använda den i sina pass.')).toBeTruthy()
    expect(screen.getAllByRole('link', { name: 'Ny övning' })).toHaveLength(1)
  })

  it('renders rows with name, meta (pattern · load · equipment) and media marks; links to the editor', () => {
    items.push(ex({}), ex({ id: 'e2', slug: 'lopning', name: 'Löpning', movement_pattern: 'locomotion', load_type: 'time', equipment: ['bodyweight'], video_url: 'https://v', media: { image: { mime: 'image/jpeg', size_bytes: 1 }, video: null } }))
    renderPage()
    expect(screen.getByText('2 övningar')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Knäböj' }).getAttribute('href')).toBe('/o/o1/coach/exercises/e1')
    expect(screen.getByText('Knäböj · Vikt · Skivstång')).toBeTruthy()
    expect(screen.getByText('Förflyttning · Tid · Kroppsvikt')).toBeTruthy()
    expect(screen.getByText('Bild')).toBeTruthy()
    expect(screen.getByText('Video')).toBeTruthy()
    expect(screen.getAllByRole('link', { name: 'Ny övning' })).toHaveLength(1)
  })

  it('filter chips are aria-pressed toggles that feed the hook; "Rensa filter" clears them', () => {
    items.push(ex({}))
    renderPage()
    const hinge = screen.getByRole('button', { name: 'Höftfällning' })
    fireEvent.click(hinge)
    expect(hinge.getAttribute('aria-pressed')).toBe('true')
    expect((lastFilters.value as { movement_pattern: string }).movement_pattern).toBe('hinge')
    fireEvent.change(screen.getByPlaceholderText('Sök på namn …'), { target: { value: 'knä' } })
    expect((lastFilters.value as { q: string }).q).toBe('knä')
    fireEvent.click(screen.getByRole('button', { name: 'Rensa filter' }))
    expect((lastFilters.value as { movement_pattern: string; q: string }).movement_pattern).toBe('')
    expect((lastFilters.value as { q: string }).q).toBe('')
  })

  it('"Saknar video" asks for the exercises without a video (the server orders them to film); "Har video" for the rest', () => {
    items.push(ex({}))
    renderPage()
    expect((lastFilters.value as { has_video?: boolean }).has_video).toBeUndefined()
    fireEvent.click(screen.getByRole('button', { name: 'Saknar video' }))
    expect((lastFilters.value as { has_video?: boolean }).has_video).toBe(false)
    expect(screen.getByText(/planka och armhävningar först/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Har video' }))
    expect((lastFilters.value as { has_video?: boolean }).has_video).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Rensa filter' }))
    expect((lastFilters.value as { has_video?: boolean }).has_video).toBeUndefined()
  })
})
