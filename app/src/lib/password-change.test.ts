import { describe, it, expect, vi, beforeEach } from 'vitest'
import i18n from '../locales'

const { authMock, authFetch } = vi.hoisted(() => ({
  authMock: { updateUser: vi.fn(), reauthenticate: vi.fn() },
  authFetch: vi.fn().mockResolvedValue(new Response(null, { status: 200 })),
}))
vi.mock('@/lib/supabase', () => ({ supabase: { auth: authMock } }))
vi.mock('@/lib/api-client', () => ({ authFetch }))

import { changePassword, requestReauthCode } from './password-change'

describe('changePassword', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    authMock.updateUser.mockReset()
    authMock.reauthenticate.mockReset()
    authFetch.mockClear()
  })

  it('updateUser ok → {status:"ok"} and posts the password-changed event', async () => {
    authMock.updateUser.mockResolvedValue({ error: null })
    const result = await changePassword('newpassword123')
    expect(result).toEqual({ status: 'ok' })
    expect(authFetch).toHaveBeenCalledWith('/api/user/password-changed-event', { method: 'POST' })
  })

  it('reauthentication_needed + reauthenticate ok → {status:"code_sent"}', async () => {
    authMock.updateUser.mockResolvedValue({ error: { code: 'reauthentication_needed', message: 'x' } })
    authMock.reauthenticate.mockResolvedValue({ error: null })
    const result = await changePassword('newpassword123')
    expect(result).toEqual({ status: 'code_sent' })
  })

  it('reauthentication_needed + reauthenticate error → {status:"code_required", message}', async () => {
    authMock.updateUser.mockResolvedValue({ error: { code: 'reauthentication_needed', message: 'x' } })
    authMock.reauthenticate.mockResolvedValue({ error: { code: 'over_email_send_rate_limit', message: 'y' } })
    const result = await changePassword('newpassword123')
    expect(result).toEqual({ status: 'code_required', message: 'För många mejl. Vänta en stund.' })
  })

  it('reauthentication_not_valid → {status:"bad_code"}', async () => {
    authMock.updateUser.mockResolvedValue({ error: { code: 'reauthentication_not_valid', message: 'x' } })
    const result = await changePassword('newpassword123', '000000')
    expect(result).toEqual({ status: 'bad_code' })
  })

  it('same_password → {status:"error", message}', async () => {
    authMock.updateUser.mockResolvedValue({ error: { code: 'same_password', message: 'x' } })
    const result = await changePassword('newpassword123')
    expect(result).toEqual({ status: 'error', message: 'Det nya lösenordet måste skilja sig från det gamla.' })
  })

  it('passes a trimmed nonce through to updateUser', async () => {
    authMock.updateUser.mockResolvedValue({ error: null })
    await changePassword('newpassword123', '1234')
    expect(authMock.updateUser).toHaveBeenCalledWith({ password: 'newpassword123', nonce: '1234' })
  })
})

describe('requestReauthCode', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    authMock.reauthenticate.mockReset()
  })

  it('resolves { error: null } on success', async () => {
    authMock.reauthenticate.mockResolvedValue({ error: null })
    expect(await requestReauthCode()).toEqual({ error: null })
  })

  it('resolves a localized error on failure', async () => {
    authMock.reauthenticate.mockResolvedValue({ error: { code: 'weak_password', message: 'x' } })
    expect(await requestReauthCode()).toEqual({ error: 'Lösenordet är för svagt.' })
  })
})
