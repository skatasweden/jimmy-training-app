import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import i18n from '../../locales'
import { StartPage } from './StartPage'

describe('StartPage', () => {
  const originalFetch = globalThis.fetch
  beforeEach(() => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    ) as unknown as typeof fetch
  })
  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('renders Swedish source strings and reports the API as up', async () => {
    // jsdom's navigator.language is en-US, so the detector picks English; pin the source language.
    await i18n.changeLanguage('sv')
    render(<StartPage />)
    expect(screen.getByRole('heading', { name: 'Finsk Sisu' })).toBeTruthy()
    expect(screen.getByText('Coachen bygger. Atleten följer och loggar.')).toBeTruthy()
    await waitFor(() => expect(screen.getByTestId('api-status').textContent).toBe('Igång'))
    expect(globalThis.fetch).toHaveBeenCalledWith('/api/health')
  })
})
