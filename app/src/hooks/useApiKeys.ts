import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson, authFetch } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'

/** A key made in the app can do everything in your space (server/api-v1/scopes.ts wildcards). */
export const FULL_ACCESS = ['read', 'write'] as const

export interface ApiKeyRecord {
  id: string
  org_id: string
  user_id: string
  label: string
  /** 'key' (made on the API page) or 'connect_link' (the "Koppla din AI" page). */
  kind: 'key' | 'connect_link'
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

/** One of your connect links ("Koppla din AI"): the raw key — only ever returned to you — and its metadata. */
export interface ConnectLink { key: string; record: Omit<ApiKeyRecord, 'created_by_name'> }

/** Your connect links, one per AI, newest first. */
export function useConnectLinks(orgId: string | undefined) {
  return useQuery({
    queryKey: qk.connectLinks(orgId ?? ''),
    queryFn: async () => (await apiJson<{ links: ConnectLink[] }>(`/api/api-keys/${orgId}/connect-links`)).links,
    enabled: !!orgId,
  })
}

/** Make a new link (the app sends no name — "Koppla din AI"; the route still takes one); the others keep working. */
export function useCreateConnectLink(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (label?: string) => (await apiJson<{ link: ConnectLink }>(`/api/api-keys/${orgId}/connect-links`, { method: 'POST', body: JSON.stringify(label?.trim() ? { label: label.trim() } : {}) })).link,
    onSuccess: (link) => {
      qc.setQueryData<ConnectLink[]>(qk.connectLinks(orgId), (xs) => [link, ...(xs ?? [])])
      void qc.invalidateQueries({ queryKey: qk.apiKeys(orgId) })
    },
  })
}

/** Delete one link: it stops working at once. */
export function useDeleteConnectLink(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => apiJson<{ id: string; revoked_at: string }>(`/api/api-keys/${orgId}/connect-links/${id}`, { method: 'DELETE' }),
    onSuccess: (_r, id) => {
      qc.setQueryData<ConnectLink[]>(qk.connectLinks(orgId), (xs) => (xs ?? []).filter((l) => l.record.id !== id))
      void qc.invalidateQueries({ queryKey: qk.apiKeys(orgId) })
    },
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
