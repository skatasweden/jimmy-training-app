import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import type { MemberRole } from './useOrganizations'

export interface Member { user_id: string; role: MemberRole; display_name: string; email: string | null; created_at: string }

/** Owner/coach only (D6) — pass `enabled=false` for athletes so the UI never fires a 403. */
export function useMembers(orgId: string | undefined, enabled = true) {
  return useQuery({ queryKey: qk.members(orgId ?? ''), queryFn: () => apiJson<Member[]>(`/api/organizations/${orgId}/members`), enabled: !!orgId && enabled })
}

export function useChangeMemberRole(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { userId: string; role: MemberRole }) => apiJson<{ ok: true }>(`/api/organizations/${orgId}/members/${p.userId}`, { method: 'PATCH', body: JSON.stringify({ role: p.role }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.members(orgId) }),
  })
}

export function useRemoveMember(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (userId: string) => apiJson<void>(`/api/organizations/${orgId}/members/${userId}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.members(orgId) })
      void qc.invalidateQueries({ queryKey: qk.orgs() })
    },
  })
}
