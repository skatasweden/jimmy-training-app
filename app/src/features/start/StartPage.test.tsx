import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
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

  it('renders the Swedish landing copy with the hero, program rows and footer', () => {
    renderPage()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Träna med en plan.Logga varje pass.',
    )
    expect(screen.getByRole('heading', { name: 'Ett skidprogram att följa hela försäsongen.' })).toBeTruthy()
    expect(screen.getByText('Plyometrik och intervaller')).toBeTruthy()
    expect(screen.getByText('Knäböj i våg mot ett 3RM-test')).toBeTruthy()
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

  it('toggles the mobile menu and its accessible label', async () => {
    const { findByRole } = renderPage()
    const button = await findByRole('button', { name: 'Öppna meny' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    button.click()
    expect((await findByRole('button', { name: 'Stäng meny' })).getAttribute('aria-expanded')).toBe('true')
  })
})
