import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { CoverImage } from './CoverImage'

describe('CoverImage (slice 3b)', () => {
  it('thumb without url shows the initial placeholder, no img', () => {
    render(<CoverImage variant="thumb" url={null} name="Benpass" />)
    const el = screen.getByTestId('cover-thumb')
    expect(el.textContent).toBe('B')
    expect(el.querySelector('img')).toBeNull()
  })
  it('thumb with url renders the image with a decorative alt', () => {
    render(<CoverImage variant="thumb" url="https://x/y.jpg" name="Benpass" />)
    const img = screen.getByTestId('cover-thumb').querySelector('img')
    expect(img?.getAttribute('src')).toBe('https://x/y.jpg')
    expect(img?.getAttribute('alt')).toBe('')
  })
  it('hero without url renders nothing; with url renders the image', () => {
    const { container, rerender } = render(<CoverImage variant="hero" url={null} name="Benpass" />)
    expect(container.firstChild).toBeNull()
    rerender(<CoverImage variant="hero" url="https://x/y.jpg" name="Benpass" />)
    expect(screen.getByTestId('cover-hero').querySelector('img')?.getAttribute('src')).toBe('https://x/y.jpg')
  })
})
