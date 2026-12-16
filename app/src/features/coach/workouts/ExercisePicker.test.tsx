import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import i18n from '../../../locales'
import type { Exercise } from '@/hooks/useExercises'

const ex = (id: string, name: string, withMedia: boolean): Exercise => ({
  id, org_id: null, slug: id, name, name_en: null, translations: {}, description: null, movement_pattern: 'pull_h', primary_muscles: [], secondary_muscles: [], equipment: [],
  load_type: 'weight', video_url: null, media: withMedia ? { image: { mime: 'image/jpeg', size_bytes: 1 }, video: { mime: 'video/mp4', size_bytes: 2 } } : { image: null, video: null },
  code: null, created_by: null, created_at: '', updated_at: '',
})
const library = [ex('e1', 'Enarms hantelrodd med stöd mot bänk', true), ex('e2', 'Planka', false)]
vi.mock('@/hooks/useExercises', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useExercises')>()
  return {
    ...mod,
    useExercises: () => ({ data: library, isLoading: false, isError: false }),
    useExerciseMediaUrls: (_org: string, id: string, enabled: boolean) => ({ data: enabled && id === 'e1' ? { image: 'https://x/img.jpg', video: 'https://x/clip.mp4', expires_in: 3600 } : undefined }),
  }
})

import { ExercisePicker } from './ExercisePicker'

describe('ExercisePicker — the image and the clip before you add an exercise', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv') })

  it('shows the image of an exercise with media and an empty frame for one without', () => {
    render(<ExercisePicker orgId="o1" onPick={() => {}} onClose={() => {}} autoFocus={false} />)
    expect(screen.getByTestId('picker-thumb').querySelector('img')?.getAttribute('src')).toBe('https://x/img.jpg')
    expect(screen.getAllByTestId('picker-thumb-empty')).toHaveLength(1)
  })

  it('a tap on the image plays the clip under the row and a second tap closes it — without adding the exercise', () => {
    const onPick = vi.fn()
    render(<ExercisePicker orgId="o1" onPick={onPick} onClose={() => {}} autoFocus={false} />)
    const thumb = screen.getByRole('button', { name: 'Visa klippet: Enarms hantelrodd med stöd mot bänk' })
    expect(screen.queryByTestId('picker-preview')).toBeNull()
    fireEvent.click(thumb)
    expect(thumb.getAttribute('aria-expanded')).toBe('true')
    const video = screen.getByTestId('picker-preview').querySelector('video')!
    expect(video.getAttribute('src')).toBe('https://x/clip.mp4')
    expect(video.getAttribute('poster')).toBe('https://x/img.jpg')
    expect(onPick).not.toHaveBeenCalled()
    fireEvent.click(thumb)
    expect(screen.queryByTestId('picker-preview')).toBeNull()
  })

  it('a tap on the name or on "+" adds the exercise; "Lägg till i passet" in the open panel too', () => {
    const onPick = vi.fn()
    render(<ExercisePicker orgId="o1" onPick={onPick} onClose={() => {}} autoFocus={false} />)
    fireEvent.click(screen.getByText('Planka'))
    expect(onPick).toHaveBeenLastCalledWith(library[1])
    fireEvent.click(screen.getAllByTestId('picker-add')[0]!)
    expect(onPick).toHaveBeenLastCalledWith(library[0])
    fireEvent.click(screen.getByRole('button', { name: 'Visa klippet: Enarms hantelrodd med stöd mot bänk' }))
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till i passet' }))
    expect(onPick).toHaveBeenCalledTimes(3)
  })
})
