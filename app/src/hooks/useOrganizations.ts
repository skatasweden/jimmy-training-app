import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'

export type MemberRole = 'owner' | 'coach' | 'athlete'
export interface OrgSummary { id: string; name: string; slug: string; role: MemberRole; created_at: string }
export interface Org { id: string; name: string; slug: string; created_by: string | null; created_at: string; updated_at: string }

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

export function useUpdateOrganization(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (name: string) => apiJson<Org>(`/api/organizations/${orgId}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
    onSuccess: (org) => {
      qc.setQueryData(qk.org(orgId), org)
      void qc.invalidateQueries({ queryKey: qk.orgs() })
    },
  })
}
