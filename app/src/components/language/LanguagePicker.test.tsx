import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import i18next from '@/locales'
import { LanguageMenu, LanguagePicker } from './LanguagePicker'

afterEach(async () => { await i18next.changeLanguage('sv'); localStorage.clear() })

describe('LanguagePicker', () => {
  it('every language is written in itself, and one tap changes the app at once', async () => {
    render(<LanguagePicker />)
    for (const name of ['Svenska', 'English', 'Suomi']) expect(screen.getByRole('button', { name })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Suomi' }))
    expect(i18next.resolvedLanguage).toBe('fi')
    expect(screen.getByRole('button', { name: 'Suomi' }).getAttribute('aria-pressed')).toBe('true')
    expect(i18next.t('common:actions.save')).not.toBe(i18next.t('common:actions.save', { lng: 'sv' }))
    // remembered on the device until it is saved on the account
    expect(localStorage.getItem('lang-picked')).toBe('fi')
  })
})

describe('LanguageMenu (start page)', () => {
  it('two taps: open the list, pick a language', () => {
    render(<LanguageMenu />)
    fireEvent.click(screen.getByTestId('language-button'))
    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    expect(i18next.resolvedLanguage).toBe('en')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.getByTestId('language-button').textContent).toContain('English')
  })
})
