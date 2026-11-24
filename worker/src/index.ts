/**
 * THE Worker entry — the only one, for local dev (workerd inside `vite dev` via
 * @cloudflare/vite-plugin) and for production/staging (`wrangler deploy`).
 * See docs/RUNTIME-PARITY.md.
 *
 * `fetch` builds the app from the typed `Env` (worker-configuration.d.ts, generated from
 * wrangler.toml) and delegates to server/mountRoutes.ts. Static assets (the SPA) are served by the
 * `[assets]` binding in wrangler.toml with `run_worker_first = ["/api/*", "/public/*", "/.well-known/*"]`, so this
 * Worker only ever sees API/public traffic (plus, in dev, whatever the plugin routes here).
 *
 * When a cron or queue is added: export `scheduled()` / `queue()` here, building the SAME
 * AppConfig from `env` — no second config path.
 */
import { Hono } from 'hono'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { buildConfig, ConfigError, type AppConfig, type RawEnv } from '../../server/config.js'
import { mountRoutes, type AppEnv } from '../../server/mountRoutes.js'

export type WorkerEnv = Env

interface Built {
  app: Hono<AppEnv>
  config: AppConfig
  supabase: SupabaseClient
}

/** Build the Hono app for a given env. Exported for tests (they build with test bindings). */
export function buildApp(env: RawEnv): Built {
  const config = buildConfig(env)
  const supabase = createClient(config.supabaseUrl, config.supabaseServiceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const app = new Hono<AppEnv>()
  mountRoutes(app, { supabase, config })
  return { app, config, supabase }
}

// Cache per isolate: env values are stable for the lifetime of an isolate, and rebuilding the
// Supabase client per request is wasteful. A different env object (tests) rebuilds.
let cached: { env: RawEnv; built: Built } | null = null

function appFor(env: RawEnv): Built {
  if (cached && cached.env === env) return cached.built
  const built = buildApp(env)
  cached = { env, built }
  return built
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    let built: Built
    try {
      built = appFor(env)
    } catch (err) {
      // A missing secret must be loud in the logs but uniform to the caller (G8).
      console.error('[config]', err instanceof ConfigError ? err.message : err)
      return Response.json({ error: 'internal_error' }, { status: 500 })
    }
    return built.app.fetch(request, env, ctx)
  },
} satisfies ExportedHandler<WorkerEnv>
