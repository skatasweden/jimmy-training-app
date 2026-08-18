/**
 * G9 — platform authority (global exercise library, admin routes). Slice 1 ships the gate as a
 * FAIL-CLOSED stub: there is no allow-list yet, so nobody is a platform admin — including the
 * local service-role bypass (userId === null), which keyholder waved through and this project
 * deliberately does not. When the first platform route arrives, the allow-list lands HERE (single
 * source), never in a route.
 */
import type { MiddlewareHandler } from 'hono'
import type { AuthVariables } from './auth.js'
import { MEMBERSHIP_DENIED_BODY } from './org-access.js'

export async function isPlatformAdmin(_userId: string | null | undefined): Promise<boolean> {
  return false
}

export function requirePlatformAdmin(): MiddlewareHandler<{ Variables: AuthVariables }> {
  return async (c, next) => {
    if (!(await isPlatformAdmin(c.get('userId')))) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    await next()
  }
}
