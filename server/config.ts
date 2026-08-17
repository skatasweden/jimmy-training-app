/**
 * AppConfig — everything server code needs from the environment, resolved ONCE per request
 * scope in worker/src/index.ts (`buildApp(env)`) and passed down explicitly.
 *
 * Server code NEVER reads `process.env`: there is no Node runtime here (workerd locally and in
 * production — docs/RUNTIME-PARITY.md §2.1). Values come from Worker secrets/vars in production
 * and from `.dev.vars` locally; both surface as the typed `Env` (worker-configuration.d.ts,
 * generated from wrangler.toml by `npm run types`).
 */

export interface AppConfig {
  /** Supabase project URL — local stack or the hosted project. */
  readonly supabaseUrl: string
  /** Service-role key. Server-only; RLS does NOT protect API routes (CLAUDE.md "Authorization"). */
  readonly supabaseServiceKey: string
  /** Public origin of the app (invitation links etc.). */
  readonly publicAppUrl: string
  /** Resend API key — empty/`dev-unused` locally (no real mail from a dev stack). */
  readonly resendApiKey: string
  /**
   * True only when SUPABASE_URL points at 127.0.0.1 / localhost. Gates the service-role bearer
   * bypass in the auth middleware: allowed locally, 403 in production (CLAUDE.md "Authentication").
   * Derived from an exact hostname match — never a substring check (`evil-localhost.attacker.com`).
   */
  readonly isLocal: boolean
}

/** Shape of what wrangler.toml declares (secrets are typed as strings by `wrangler types`). */
export interface RawEnv {
  SUPABASE_URL?: string
  SUPABASE_SERVICE_KEY?: string
  PUBLIC_APP_URL?: string
  RESEND_API_KEY?: string
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConfigError'
  }
}

export function isLocalSupabaseUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname
    return host === '127.0.0.1' || host === 'localhost'
  } catch {
    return false
  }
}

function required(env: RawEnv, key: keyof RawEnv): string {
  const value = env[key]
  if (!value) throw new ConfigError(`Missing required environment value: ${key}`)
  return value
}

/** Build the config from the Worker env. Throws ConfigError on a missing required value. */
export function buildConfig(env: RawEnv): AppConfig {
  const supabaseUrl = required(env, 'SUPABASE_URL')
  return {
    supabaseUrl,
    supabaseServiceKey: required(env, 'SUPABASE_SERVICE_KEY'),
    publicAppUrl: required(env, 'PUBLIC_APP_URL'),
    resendApiKey: env.RESEND_API_KEY ?? '',
    isLocal: isLocalSupabaseUrl(supabaseUrl),
  }
}
