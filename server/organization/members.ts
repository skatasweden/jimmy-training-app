/**
 * Who is in a space. One account = one space (spec 2026-11-22), so this is always the single
 * owner — it exists only because `GET /api/v1/members` is part of the frozen v1 contract.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { isMemberRole, type MemberRole } from '../middleware/org-access.js'

export interface MemberView {
  user_id: string
  role: MemberRole
  display_name: string
  email: string | null
  created_at: string
}

/** null on a query error (route answers 500). Two queries — memberships and profiles have no direct FK. */
export async function listMembers(supabase: SupabaseClient, orgId: string): Promise<MemberView[] | null> {
  const { data: rows, error } = await supabase
    .from('organization_memberships')
    .select('user_id, role, created_at')
    .eq('org_id', orgId)
    .order('created_at', { ascending: true })
  if (error || !rows) return null
  const ids = rows.map((r) => r.user_id as string)
  const profiles = new Map<string, { display_name: string; email: string | null }>()
  if (ids.length > 0) {
    const { data: ps } = await supabase.from('user_profiles').select('id, display_name, email').in('id', ids)
    for (const p of ps ?? []) profiles.set(p.id as string, { display_name: p.display_name as string, email: (p.email as string | null) ?? null })
  }
  return rows.map((r) => ({
    user_id: r.user_id as string,
    role: r.role as MemberRole,
    display_name: profiles.get(r.user_id as string)?.display_name ?? '',
    email: profiles.get(r.user_id as string)?.email ?? null,
    created_at: r.created_at as string,
  }))
}
