/**
 * THE route list. The single Worker entry (worker/src/index.ts) calls this — locally and in
 * production — so there is exactly one place where routes are mounted (docs/RUNTIME-PARITY.md
 * §2, CLAUDE.md "Single Source Of Truth"). Add every new domain router HERE, nowhere else.
 *
 * Order matters:
 *   1. onError — uniform 500, never `String(err)` to the client (G8)
 *   2. /api/health, /public/* and /.well-known/* — BEFORE auth (liveness, public surfaces, and
 *      the plain "there is no OAuth here" answer MCP clients probe for)
 *   3. authMiddleware on /api/* — everything below is authenticated
 *   4. domain routers, then the MCP endpoint, then /api/v1 mounted explicitly
 */
import type { Hono } from 'hono'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AppConfig } from './config.js'
import { authMiddleware } from './middleware/auth.js'
import { createUserRoutes } from './user/routes.js'
import { createOrganizationRoutes } from './organization/routes.js'
import { createExerciseRoutes } from './exercise/routes.js'
import { createNameRoutes } from './names/routes.js'
import { createWorkoutRoutes } from './workout/routes.js'
import { createProgramRoutes } from './program/routes.js'
import { createAssignmentRoutes } from './assignment/routes.js'
import { createAssignmentPlanRoutes } from './assignment-plan/routes.js'
import { createSessionRoutes } from './session/routes.js'
import { createFavoriteRoutes } from './favorites/routes.js'
import { createExploreRoutes } from './explore/routes.js'
import { createApiKeyRoutes } from './api-keys/routes.js'
import { createAbilityRoutes } from './ability/routes.js'
import { createSocialRoutes } from './social/routes.js'
import { createApiV1Routes } from './api-v1/routes.js'
import { createMcpRoutes } from './mcp/routes.js'
import { MCP_PATH } from './middleware/auth.js'
import type { AppEnv } from './app-env.js'
import { rangeResponse } from './media/range.js'
export type { AppEnv } from './app-env.js'

export interface AppDeps {
  supabase: SupabaseClient
  config: AppConfig
}

export function mountRoutes(app: Hono<AppEnv>, deps: AppDeps): void {
  const { config } = deps

  app.onError((err, c) => {
    // Log the real error server-side; the client gets a uniform envelope (G8).
    console.error('[unhandled]', err instanceof Error ? err.stack ?? err.message : err)
    return c.json({ error: 'internal_error' }, 500)
  })

  app.notFound((c) => c.json({ error: 'not_found' }, 404))

  // 2. Unauthenticated surfaces — mounted before the auth wall.
  app.get('/api/health', (c) =>
    c.json({
      ok: true,
      service: 'finsksisu-app',
      // Never leak secrets/URLs here; `local` is safe and useful for the smoke tests.
      local: config.isLocal,
    }),
  )
  // /public/* routers (invitation by token, …) mount here in slice 2.

  // OAuth discovery probes (`/.well-known/oauth-protected-resource[/…]`, `oauth-authorization-server`,
  // `openid-configuration`): an MCP client asks for them before or after it connects. This server
  // has no OAuth — the answer must be a plain JSON 404, never the SPA's index.html (wrangler.toml
  // `run_worker_first` sends /.well-known/* here instead of to the static assets).
  app.all('/.well-known/*', (c) => c.json({ error: 'not_found' }, 404))

  // Product films (`app/public/video/`): static files, but Safari on iPhone needs byte ranges and
  // Workers Static Assets do not give them — `run_worker_first` sends /video/* here, the file is
  // read through the ASSETS binding and cut by `rangeResponse()` (server/media/range.ts).
  app.get('/video/*', async (c) => {
    const assets = (c.env as { ASSETS?: Fetcher } | undefined)?.ASSETS
    if (!assets) return c.json({ error: 'not_found' }, 404)
    const url = new URL(c.req.url)
    const full = await assets.fetch(new Request(`${url.origin}${url.pathname}`))
    // An unknown film falls through to the SPA's index.html (not_found_handling) — say 404 instead.
    if ((full.headers.get('content-type') ?? '').startsWith('text/html')) return c.json({ error: 'not_found' }, 404)
    return rangeResponse(c.req.raw, full)
  })

  // 3. The auth wall. Everything under /api/* from here on requires a verified caller.
  app.use('/api/*', authMiddleware(config, deps.supabase))

  // 4. Domain routers — one line per domain, added in the slice that builds it:
  app.route('/api/user', createUserRoutes(deps))
  app.route('/api/organizations', createOrganizationRoutes(deps))
  app.route('/api/exercises', createExerciseRoutes(deps))
  app.route('/api/names', createNameRoutes(deps))
  app.route('/api/workouts', createWorkoutRoutes(deps))
  app.route('/api/programs', createProgramRoutes(deps))
  app.route('/api/assignments', createAssignmentRoutes(deps))
  app.route('/api/assignments', createAssignmentPlanRoutes(deps)) // the plan queue (deeper paths — no clash)
  app.route('/api/sessions', createSessionRoutes(deps))
  app.route('/api/favorites', createFavoriteRoutes(deps))
  app.route('/api/explore', createExploreRoutes(deps)) // published content, G1-only (spec 2026-08-28)
  app.route('/api/api-keys', createApiKeyRoutes(deps))
  app.route('/api/abilities', createAbilityRoutes(deps)) // what the person can do: 1RM, FTP, max heart rate … (spec 2026-11-23)
  app.route('/api/social', createSocialRoutes(deps)) // people, follows, notifications — user-scoped (spec 2026-11-26 social)
  // app.route('/api/invitations',   createInvitationRoutes(deps))     // slice 2b (deferred)
  // 5. The MCP endpoint — a facade over /api/v1 that sends each tool call back through THIS app
  //    (server/mcp/routes.ts). Mounted before /api/v1 so the v1 catch-all never sees it.
  app.route(MCP_PATH, createMcpRoutes(deps, app))
  // 6. The frozen external contract — explicit, last (slice 8, docs/EXTERNAL-API.md).
  app.route('/api/v1', createApiV1Routes(deps))
}
