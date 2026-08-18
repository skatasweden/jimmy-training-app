/**
 * /api/user — the signed-in person's own profile, activity and GDPR export. USER-scoped (no org):
 * G1 by the auth wall; every handler additionally requires a person (the local service bypass has
 * none → 401). Writes go through the positive allow-list PROFILE_WRITABLE_FIELDS (G5); the DB
 * trigger writes the `profile_updated` diff. Errors are fixed strings, never `String(err)` (G8).
 */
import { Hono, type Context } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { pickAllowed } from '../middleware/org-access.js'
import { UNAUTHORIZED_BODY } from '../middleware/auth.js'
import { logUserEvent } from './events.js'

export const PROFILE_WRITABLE_FIELDS = ['display_name', 'locale'] as const
const LOCALES = new Set(['sv', 'en'])
const PROFILE_COLUMNS = 'id, display_name, email, locale, is_active, created_at, updated_at'
const MAX_DISPLAY_NAME = 80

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

  app.get('/profile', async (c) => {
    const userId = personId(c)!
    const { data, error } = await supabase.from('user_profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle()
    if (error) return c.json({ error: 'profile_read_failed' }, 500)
    if (!data) return c.json({ error: 'not_found' }, 404)
    return c.json(data)
  })

  app.patch('/profile', async (c) => {
    const userId = personId(c)!
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') return c.json({ error: 'invalid_body' }, 400)

    const updates = pickAllowed(body, PROFILE_WRITABLE_FIELDS)
    if ('display_name' in updates) {
      const name = typeof updates.display_name === 'string' ? updates.display_name.trim() : ''
      if (name.length === 0 || name.length > MAX_DISPLAY_NAME) return c.json({ error: 'invalid_display_name' }, 400)
      updates.display_name = name
    }
    if ('locale' in updates && !LOCALES.has(updates.locale as string)) return c.json({ error: 'invalid_locale' }, 400)
    if (Object.keys(updates).length === 0) return c.json({ error: 'no_valid_fields' }, 400)

    const { data, error } = await supabase
      .from('user_profiles')
      .update(updates)
      .eq('id', userId)
      .select(PROFILE_COLUMNS)
      .single()
    if (error || !data) {
      console.error('[user] profile update failed', error?.message)
      return c.json({ error: 'profile_update_failed' }, 500)
    }
    return c.json(data)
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
    const [profileRes, membershipsRes, eventsRes] = await Promise.all([
      supabase.from('user_profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle(),
      supabase.from('organization_memberships').select('org_id, role, created_at').eq('user_id', userId),
      supabase.from('user_events').select('event_type, occurred_at, org_id, details, performed_by_display_name, ip_address, user_agent').eq('user_id', userId).order('occurred_at', { ascending: true }),
    ])
    if (profileRes.error || membershipsRes.error || eventsRes.error) return c.json({ error: 'export_failed' }, 500)

    // Org names for the memberships (allow-listed columns only — never `*`).
    const orgIds = (membershipsRes.data ?? []).map((m) => m.org_id as string)
    const orgNames = new Map<string, string>()
    if (orgIds.length > 0) {
      const { data: orgs } = await supabase.from('organizations').select('id, name').in('id', orgIds)
      for (const o of orgs ?? []) orgNames.set(o.id as string, o.name as string)
    }

    await logUserEvent(supabase, c, {
      userId,
      performedBy: userId,
      eventType: 'gdpr_data_exported',
      details: { memberships_count: orgIds.length, events_count: eventsRes.data?.length ?? 0 },
    })

    const exportedAt = new Date()
    const body = {
      exported_at: exportedAt.toISOString(),
      profile: profileRes.data,
      memberships: (membershipsRes.data ?? []).map((m) => ({ ...m, org_name: orgNames.get(m.org_id as string) ?? null })),
      events: eventsRes.data ?? [],
    }
    return new Response(JSON.stringify(body, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="finsksisu-export-${exportedAt.toISOString().slice(0, 10)}.json"`,
        'Cache-Control': 'no-store',
      },
    })
  })

  return app
}
