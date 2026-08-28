import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'

export type MemberRole = 'owner' | 'coach' | 'athlete'
export interface OrgSummary { id: string; name: string; slug: string; role: MemberRole; is_personal: boolean; created_at: string }
export type JoinMode = 'invite' | 'open'
export interface Org { id: string; name: string; slug: string; join_mode: JoinMode; is_personal: boolean; created_by: string | null; created_at: string; updated_at: string }
export interface OpenOrgSummary { id: string; name: string; slug: string }
export interface JoinResult { org_id: string; role: MemberRole; created: boolean }

export function useOrganizations() {
  return useQuery({ queryKey: qk.orgs(), queryFn: () => apiJson<OrgSummary[]>('/api/organizations') })
}

export function useCreateOrganization() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (name: string) => apiJson<{ org: Org; role: MemberRole }>('/api/organizations', { method: 'POST', body: JSON.stringify({ name }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.orgs() }),
  })
}

export function useOrganization(orgId: string | undefined) {
  return useQuery({ queryKey: qk.org(orgId ?? ''), queryFn: () => apiJson<Org>(`/api/organizations/${orgId}`), enabled: !!orgId, retry: false })
}

export function useMyRole(orgId: string | undefined) {
  return useQuery({ queryKey: qk.myRole(orgId ?? ''), queryFn: () => apiJson<{ role: MemberRole }>(`/api/organizations/${orgId}/my-role`), enabled: !!orgId, retry: false })
}

/** Open orgs the signed-in user is NOT a member of — the "Följ" list on `/` (slice 2). */
export function useOpenOrganizations() {
  return useQuery({ queryKey: qk.openOrgs(), queryFn: () => apiJson<OpenOrgSummary[]>('/api/organizations/open') })
}

/** Self-join an open org (athlete). Idempotent server-side; the server decides join_mode, never the UI. */
export function useJoinOrganization() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (orgId: string) => apiJson<JoinResult>(`/api/organizations/${orgId}/join`, { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.orgs() }) // matches ['orgs'] AND ['orgs','open']
    },
  })
}

export type OrgPatch = Partial<Pick<Org, 'name' | 'join_mode'>>

export function useUpdateOrganization(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (patch: OrgPatch) => apiJson<Org>(`/api/organizations/${orgId}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    onSuccess: (org) => {
      qc.setQueryData(qk.org(orgId), org)
      void qc.invalidateQueries({ queryKey: qk.orgs() })
    },
  })
}
