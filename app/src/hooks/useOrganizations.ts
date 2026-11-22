import { useQuery } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'

/**
 * One account = one space (spec 2026-11-22). The database still calls it an organization — the
 * personal one every account gets automatically — but the app never shows that word, and there
 * is no way to create, join or switch to another.
 */
export type MemberRole = 'owner' | 'coach' | 'athlete'
export interface OrgSummary { id: string; name: string; slug: string; role: MemberRole; is_personal: boolean; created_at: string }
export interface Org { id: string; name: string; slug: string; is_personal: boolean; created_by: string | null; created_at: string; updated_at: string }

export function useOrganizations() {
  return useQuery({ queryKey: qk.orgs(), queryFn: () => apiJson<OrgSummary[]>('/api/organizations') })
}

/** The signed-in account's space, or null while it loads (or for the first seconds of a brand-new account). */
export function useMySpace(): OrgSummary | null {
  const orgs = useOrganizations()
  return (orgs.data ?? []).find((o) => o.is_personal) ?? null
}

export function useOrganization(orgId: string | undefined) {
  return useQuery({ queryKey: qk.org(orgId ?? ''), queryFn: () => apiJson<Org>(`/api/organizations/${orgId}`), enabled: !!orgId, retry: false })
}

export function useMyRole(orgId: string | undefined) {
  return useQuery({ queryKey: qk.myRole(orgId ?? ''), queryFn: () => apiJson<{ role: MemberRole }>(`/api/organizations/${orgId}/my-role`), enabled: !!orgId, retry: false })
}
