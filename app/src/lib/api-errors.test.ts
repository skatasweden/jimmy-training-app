import { describe, expect, it } from 'vitest'
import i18n from '../locales'
import { ApiError, NetworkError } from './api-client'
import { apiErrorText } from './api-errors'

describe('apiErrorText', () => {
  it('names the network failure distinctly and keeps everything else generic', async () => {
    await i18n.changeLanguage('sv')
    expect(apiErrorText(new NetworkError(new TypeError('Failed to fetch')))).toBe('Ingen anslutning — försök igen.')
    expect(apiErrorText(new ApiError(500, 'delete_failed'))).toBe('Något gick fel. Försök igen.')
    expect(apiErrorText(undefined)).toBe('Något gick fel. Försök igen.')
    await i18n.changeLanguage('en')
    expect(apiErrorText(new NetworkError(null))).toBe('No connection — try again.')
  })
})
