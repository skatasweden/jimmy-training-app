/**
 * /api/user — the signed-in person's own profile, activity and GDPR export (gdpr-export.ts — every
 * personal table, JT-F007). USER-scoped (no org):
 * G1 by the auth wall; every handler additionally requires a person (the local service bypass has
 * none → 401). Profile reads/writes (name, language, bio, the profile picture) go through ONE engine,
 * server/social/profile.ts (positive allow-list PROFILE_WRITABLE_FIELDS); the DB trigger writes the
 * `profile_updated` diff. Errors are fixed strings, never `String(err)` (G8).
 */
import { Hono, type Context } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { UNAUTHORIZED_BODY } from '../middleware/auth.js'
import { logUserEvent } from './events.js'
import { buildGdprExport } from './gdpr-export.js'
import { ensurePersonalOrg } from '../organization/personal.js'
import { parseMediaUpload } from '../social/media.js'
import { readOwnProfile, removeAvatar, setAvatar, updateOwnProfile } from '../social/profile.js'

/** The person behind the request, or null when the caller is the local service bypass. */
function personId(c: Context<AppEnv>): string | null {
  return c.get('userId')
}

export function createUserRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()

  // Every route here needs a person.
  app.use('*', async (c, next) => {
    if (!personId(c)) return c.json(UNAUTHORIZED_BODY, 401)
    await next()
  })

  // The profile engine (server/social/profile.ts) is shared with /api/v1/profile.
  app.get('/profile', async (c) => {
    const r = await readOwnProfile(supabase, personId(c)!)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.profile)
  })

  app.patch('/profile', async (c) => {
    const body = await c.req.json().catch(() => null)
    const r = await updateOwnProfile(supabase, personId(c)!, body)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.profile)
  })

  // The profile picture: the raw image bytes (the browser sends a ≤ 800 px JPEG).
  app.put('/profile/avatar', async (c) => {
    const q = parseMediaUpload('image', undefined, c.req.header('content-length'))
    if (!q.ok) return c.json({ error: q.error }, q.status)
    const r = await setAvatar(supabase, personId(c)!, await c.req.arrayBuffer())
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.profile)
  })

  app.delete('/profile/avatar', async (c) => {
    const r = await removeAvatar(supabase, personId(c)!)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.profile)
  })

  for (const [path, eventType] of [
    ['/login-event', 'login'],
    ['/logout-event', 'logout'],
    ['/password-changed-event', 'password_changed'],
  ] as const) {
    app.post(path, async (c) => {
      const userId = personId(c)!
      await logUserEvent(supabase, c, { userId, performedBy: userId, eventType })
      return c.json({ ok: true })
    })
  }

  // The personal space (spec 2026-08-28 §1.2): idempotent, self-only by construction (G1; the
  // person-guard above rejects the local service bypass).
  app.post('/personal-org', async (c) => {
    const userId = personId(c)!
    const r = await ensurePersonalOrg(supabase, c, userId)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ org: r.org, role: 'owner', created: r.created }, r.created ? 201 : 200)
  })

  app.get('/events', async (c) => {
    const userId = personId(c)!
    const { data, error } = await supabase
      .from('user_events')
      .select('id, event_type, occurred_at, org_id, details, performed_by_display_name, ip_address, user_agent')
      .eq('user_id', userId)
      .order('occurred_at', { ascending: false })
      .limit(50)
    if (error) return c.json({ error: 'events_read_failed' }, 500)
    return c.json(data ?? [])
  })

  app.get('/gdpr-export', async (c) => {
    const userId = personId(c)!
    const exp = await buildGdprExport(supabase, userId)
    if (!exp) return c.json({ error: 'export_failed' }, 500)

    await logUserEvent(supabase, c, {
      userId,
      performedBy: userId,
      eventType: 'gdpr_data_exported',
      details: { ...exp.counts },
    })

    return new Response(JSON.stringify(exp.body, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="finsksisu-export-${exp.body.exported_at.slice(0, 10)}.json"`,
        'Cache-Control': 'no-store',
      },
    })
  })

  return app
}
