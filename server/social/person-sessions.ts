/**
 * Another person's sessions in detail (the owner's list 2026-12-16 §7): readable when the person
 * shares `sessions` with the viewer (sharing.ts) — what was planned and done, set by set, with how
 * hard it felt. Never the secret note (athlete_notes). The person's own AI, and a follower's AI,
 * read exactly what the person / the follower may read in the app.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { personalOrgId } from '../organization/personal.js'
import { listSessions, readSession } from '../session/read.js'
import type { SessionDto, SessionSummaryDto } from '../session/shared.js'
import { relationTo } from './profile.js'
import { canSeeItem } from './sharing.js'

type Fail = { ok: false; status: 404 | 500; error: string; message?: string }
const HIDDEN: Fail = { ok: false, status: 404, error: 'not_found', message: 'No sessions shared with you by this person.' }

async function gate(supabase: SupabaseClient, viewerId: string, userId: string): Promise<{ ok: true; orgId: string } | Fail> {
  const r = await relationTo(supabase, viewerId, userId)
  if (!r) return { ok: false, status: 500, error: 'read_failed' }
  if (r.relation !== 'self' && !canSeeItem(r.sharing, 'sessions', r.relation)) return HIDDEN
  if (r.relation !== 'self') {
    const { data } = await supabase.from('user_profiles').select('is_active').eq('id', userId).maybeSingle()
    if (!(data as { is_active?: boolean } | null)?.is_active) return HIDDEN
  }
  const orgId = await personalOrgId(supabase, userId)
  if (!orgId) return HIDDEN
  return { ok: true, orgId }
}

/** Their completed sessions, newest first (summaries, no note). */
export async function listPersonSessions(supabase: SupabaseClient, viewerId: string, userId: string, limit = 50, offset = 0): Promise<{ ok: true; sessions: SessionSummaryDto[] } | Fail> {
  const g = await gate(supabase, viewerId, userId)
  if (!g.ok) return g
  const list = await listSessions(supabase, g.orgId, { status: 'completed', limit: Math.min(Math.max(limit, 1), 200), offset: Math.max(offset, 0) }, userId)
  if (!list) return { ok: false, status: 500, error: 'read_failed' }
  return { ok: true, sessions: list.map((s) => ({ ...s, athlete_notes: viewerId === userId ? s.athlete_notes : null })) }
}

/** One of their completed sessions, set by set (no note). */
export async function readPersonSession(supabase: SupabaseClient, viewerId: string, userId: string, sessionId: string): Promise<{ ok: true; session: SessionDto } | Fail> {
  const g = await gate(supabase, viewerId, userId)
  if (!g.ok) return g
  const s = await readSession(supabase, g.orgId, sessionId)
  if (!s || s.athlete_user_id !== userId || s.status !== 'completed') return { ok: false, status: 404, error: 'not_found' }
  if (viewerId === userId) return { ok: true, session: s }
  // another person: the training only — no note, no per-set notes, no post or media (those are read through the feed)
  const safe = { ...s, athlete_notes: null, post: null, media: [], logs: s.logs.map((l) => ({ ...l, adjustment_note: null })) } as SessionDto
  return { ok: true, session: safe }
}
