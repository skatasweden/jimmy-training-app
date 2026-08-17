import { describe, it, expect, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../locales'
import { StartPage } from './StartPage'

function renderPage() {
  return render(
    <MemoryRouter>
      <StartPage />
    </MemoryRouter>,
  )
}

describe('StartPage', () => {
  beforeEach(async () => {
    // jsdom's navigator.language is en-US, so the detector picks English; pin the source language.
    await i18n.changeLanguage('sv')
  })

  it('renders the Swedish landing copy with the hero, the three steps and the footer', () => {
    renderPage()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Träna med en plan.Logga varje pass.',
    )
    for (const step of ['Öppna', 'Gör', 'Logga']) {
      expect(screen.getByRole('heading', { level: 3, name: step })).toBeTruthy()
    }
    expect(screen.getByText('Steg 3 av 3')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Jimmy Taivaloja.' })).toBeTruthy()
    expect(screen.getByText('© 2026 Finsk Sisu')).toBeTruthy()
  })

  it('links every login call-to-action to /login', () => {
    renderPage()
    const loginLinks = screen.getAllByRole('link', { name: /Logga in/ })
    expect(loginLinks.length).toBeGreaterThanOrEqual(3)
    for (const link of loginLinks) expect(link.getAttribute('href')).toBe('/login')
  })

  it('reveals content immediately when IntersectionObserver is unavailable (jsdom)', () => {
    const { container } = renderPage()
    const reveals = container.querySelectorAll('.reveal')
    expect(reveals.length).toBeGreaterThan(10)
    for (const el of reveals) expect(el.classList.contains('is-in')).toBe(true)
  })

  it('shows the nine curated Instagram posts as tiles and opens the official embed in the player', () => {
    const { container } = renderPage()
    const tiles = container.querySelectorAll('button.insta__tile')
    expect(tiles.length).toBe(9)
    // Nothing on the page is embedded (no Meta script) until a visitor opens a post
    expect(container.querySelector('blockquote.instagram-media')).toBeNull()
    expect(document.getElementById('instagram-embed-js')).toBeNull()
    fireEvent.click(tiles[2])
    const embed = container.querySelector('blockquote.instagram-media')
    expect(embed?.getAttribute('data-instgrm-permalink')).toBe('https://www.instagram.com/reel/DS2mO6FjNM7/')
    expect(document.getElementById('instagram-embed-js')).not.toBeNull()
  })

  it('toggles the mobile menu and its accessible label', async () => {
    const { findByRole } = renderPage()
    const button = await findByRole('button', { name: 'Öppna meny' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    button.click()
    expect((await findByRole('button', { name: 'Stäng meny' })).getAttribute('aria-expanded')).toBe('true')
  })
})
