import { describe, it, expect } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import '../../../../locales'
import type { SessionMedia } from '@/hooks/useSessions'
import { fitsWhole, frameRatio, SessionMediaGallery } from './SessionMediaGallery'

const item = (over: Partial<SessionMedia> = {}): SessionMedia => ({
  id: 'm1', post_id: 's1', exercise_id: null, kind: 'image', mime: 'image/jpeg', size_bytes: 1, position: 0,
  url: 'https://signed/a', poster_url: null, created_at: '', ...over,
})

describe('the feed frame takes the first item\'s shape (Instagram\'s limits)', () => {
  it('frameRatio: square when unknown, landscape down to 1.91:1, portrait up to 4:5', () => {
    expect(frameRatio({})).toBe(1)
    expect(frameRatio({ width: 1600, height: 900 })).toBe(1.778)
    expect(frameRatio({ width: 3840, height: 1080 })).toBe(1.91)
    expect(frameRatio({ width: 1080, height: 1920 })).toBe(0.8)
  })
  it('in the feed a 16:9 photo is framed wide; the history record keeps the square', () => {
    const { rerender } = render(<SessionMediaGallery media={[item({ width: 1600, height: 900 })]} exerciseNames={{}} flush />)
    expect(screen.getByTestId('gallery-frame').style.aspectRatio).toBe('1.778')
    rerender(<SessionMediaGallery media={[item({ width: 1600, height: 900 })]} exerciseNames={{}} />)
    expect(screen.getByTestId('gallery-frame').className).toContain('aspect-square')
  })
  it('a slide far from the frame\'s shape shows whole (a tall photo after a wide one); close shapes fill it', () => {
    expect(fitsWhole({ width: 2160, height: 3840 }, 1.778)).toBe(true)
    expect(fitsWhole({ width: 1080, height: 1920 }, 0.8)).toBe(false) // the 4:5 crop of a tall first photo, as Instagram
    expect(fitsWhole({ width: 1200, height: 900 }, 1.778)).toBe(false)
    expect(fitsWhole({}, 1.778)).toBe(false)
    const media = [item({ width: 1600, height: 900 }), item({ id: 'm2', width: 2160, height: 3840, url: 'https://signed/b' })]
    const { container, rerender } = render(<SessionMediaGallery media={media} exerciseNames={{}} flush />)
    expect([...container.querySelectorAll('img')].map((i) => i.dataset.fit)).toEqual(['object-cover', 'object-contain'])
    rerender(<SessionMediaGallery media={media} exerciseNames={{}} />)
    expect([...container.querySelectorAll('img')].map((i) => i.dataset.fit)).toEqual(['object-cover', 'object-cover'])
  })
})

describe('tapping a slide opens it full screen', () => {
  const media = [
    item({ width: 1600, height: 900 }),
    item({ id: 'm2', kind: 'video', mime: 'video/mp4', url: 'https://signed/v', poster_url: 'https://signed/p', exercise_id: 'ex1' }),
  ]
  it('an image opens the viewer at that image; Close and Esc close it', () => {
    render(<SessionMediaGallery media={media} exerciseNames={{ ex1: 'Knäböj' }} flush />)
    expect(screen.queryByTestId('media-viewer')).toBeNull()
    fireEvent.click(screen.getByTestId('gallery-open'))
    const viewer = screen.getByTestId('media-viewer')
    expect(viewer.getAttribute('role')).toBe('dialog')
    expect(within(viewer).getAllByTestId('viewer-item')).toHaveLength(2)
    expect(viewer.textContent).toContain('1 of 2')
    expect(document.body.style.overflow).toBe('hidden')
    fireEvent.click(within(viewer).getByRole('button', { name: 'Close' }))
    expect(screen.queryByTestId('media-viewer')).toBeNull()
    expect(document.body.style.overflow).toBe('')
    fireEvent.click(screen.getByTestId('gallery-open'))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('media-viewer')).toBeNull()
  })
  it('a video\'s play button opens the viewer at that video, with its exercise under it; the gallery never plays inline', () => {
    const { container } = render(<SessionMediaGallery media={media} exerciseNames={{ ex1: 'Knäböj' }} flush />)
    expect(container.querySelector('video')?.hasAttribute('controls')).toBe(false)
    fireEvent.click(screen.getByTestId('gallery-play'))
    const viewer = screen.getByTestId('media-viewer')
    expect(viewer.textContent).toContain('2 of 2')
    expect(viewer.textContent).toContain('Knäböj')
    expect(viewer.querySelector('video')?.hasAttribute('controls')).toBe(true)
  })
})
