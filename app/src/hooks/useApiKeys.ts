import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson, authFetch } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'

/** Mirrors server/api-v1/scopes.ts — the frozen resource list + the two wildcards. */
export const SCOPE_RESOURCES = ['exercises', 'workouts', 'programs', 'assignments', 'sessions', 'members'] as const
export type ScopeResource = (typeof SCOPE_RESOURCES)[number]

export interface ApiKeyRecord {
  id: string
  org_id: string
  user_id: string
  label: string
  token_prefix: string
  scopes: string[]
  expires_at: string | null
  last_used_at: string | null
  revoked_at: string | null
  created_at: string
  created_by_name: string | null
}

export interface MintedKey { key: string; record: ApiKeyRecord }
export interface MintInput { label: string; scopes: string[]; expires_at?: string | null }

export function useApiKeys(orgId: string | undefined) {
  return useQuery({
    queryKey: qk.apiKeys(orgId ?? ''),
    queryFn: async () => (await apiJson<{ keys: ApiKeyRecord[] }>(`/api/api-keys/${orgId}`)).keys,
    enabled: !!orgId,
  })
}

export function useMintApiKey(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: MintInput) => apiJson<MintedKey>(`/api/api-keys/${orgId}`, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.apiKeys(orgId) }),
  })
}

export function useRevokeApiKey(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (keyId: string) => apiJson<{ id: string; revoked_at: string }>(`/api/api-keys/${orgId}/${keyId}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.apiKeys(orgId) }),
  })
}

/** The generated integration prompt (text/plain) — the same `/api/v1/prompt` a key reads, here via the session JWT + ?org_id=. */
export function useApiPrompt(orgId: string | undefined) {
  return useQuery({
    queryKey: qk.apiPrompt(orgId ?? ''),
    queryFn: async () => {
      const res = await authFetch(`/api/v1/prompt?org_id=${encodeURIComponent(orgId ?? '')}`)
      if (!res.ok) throw new Error(`prompt ${res.status}`)
      return res.text()
    },
    enabled: !!orgId,
    staleTime: 5 * 60_000,
  })
}
