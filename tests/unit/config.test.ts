import { describe, it, expect } from 'vitest'
import { buildConfig, ConfigError, isLocalSupabaseUrl } from '../../server/config'

describe('AppConfig', () => {
  it('isLocal is an exact hostname match, never a substring', () => {
    expect(isLocalSupabaseUrl('http://127.0.0.1:54621')).toBe(true)
    expect(isLocalSupabaseUrl('http://localhost:54621')).toBe(true)
    expect(isLocalSupabaseUrl('https://vttihgjpwlotrjwrxrfo.supabase.co')).toBe(false)
    expect(isLocalSupabaseUrl('https://evil-localhost.attacker.com')).toBe(false)
    expect(isLocalSupabaseUrl('https://localhost.attacker.com')).toBe(false)
    expect(isLocalSupabaseUrl('not a url')).toBe(false)
  })

  it('throws ConfigError on a missing required value (fail loud, not fail open)', () => {
    expect(() => buildConfig({})).toThrow(ConfigError)
    expect(() =>
      buildConfig({ SUPABASE_URL: 'http://127.0.0.1:54621', SUPABASE_SERVICE_KEY: 'k' }),
    ).toThrow(/PUBLIC_APP_URL/)
  })

  it('builds from a complete env', () => {
    const c = buildConfig({
      SUPABASE_URL: 'https://vttihgjpwlotrjwrxrfo.supabase.co',
      SUPABASE_SERVICE_KEY: 'k',
      PUBLIC_APP_URL: 'https://finsksisu.app',
    })
    expect(c.isLocal).toBe(false)
    expect(c.resendApiKey).toBe('')
  })
})
