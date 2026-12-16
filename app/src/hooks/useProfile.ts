import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson, authFetch, uploadWithProgress } from '@/lib/api-client'
import { compressImage } from '@/lib/image-compress'
import { qk } from '@/lib/query-keys'

export interface Profile {
  id: string
  display_name: string
  email: string | null
  /** The account's UI language code (see app/src/locales/languages.ts). */
  locale: string
  is_active: boolean
  /** A short line about you (≤ 160), shown on your profile to everybody who finds you. */
  bio: string | null
  /** Signed URL (1 h) of your profile picture; null = the initial is drawn. */
  avatar_url: string | null
  /** What you share, item by item (server/social/sharing.ts). */
  sharing: Sharing
  created_at: string
  updated_at: string
}

/** Mirrors server/social/sharing.ts. */
export const SHARING_ITEMS = ['body_weight', 'abilities', 'stats', 'sessions'] as const
export type SharingItem = (typeof SHARING_ITEMS)[number]
export const SHARING_LEVELS = ['private', 'followers', 'public'] as const
export type SharingLevel = (typeof SHARING_LEVELS)[number]
export type Sharing = Record<SharingItem, SharingLevel>

/** The profile picture is compressed in the browser to at most this edge (spec 2026-11-26 social §5.2). */
export const AVATAR_MAX_EDGE = 800
export interface UserEvent { id: string; event_type: string; occurred_at: string; org_id: string | null; details: Record<string, unknown>; performed_by_display_name: string | null }

export function useProfile() {
  return useQuery({ queryKey: qk.profile(), queryFn: () => apiJson<Profile>('/api/user/profile') })
}

export function useUpdateProfile() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: Partial<Pick<Profile, 'display_name' | 'locale' | 'bio'>> & { sharing?: Partial<Sharing> }) => apiJson<Profile>('/api/user/profile', { method: 'PATCH', body: JSON.stringify(p) }),
    onSuccess: (profile) => {
      qc.setQueryData(qk.profile(), profile)
      void qc.invalidateQueries({ queryKey: qk.events() })
      // your name and bio are on every card of yours in Flöde and on your profile
      void qc.invalidateQueries({ queryKey: qk.socialRoot() })
    },
  })
}

/** Set the profile picture: compressed to ≤ 800 px JPEG here, magic-byte checked by the server. */
export function useUploadAvatar() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (file: File) => uploadWithProgress<Profile>('/api/user/profile/avatar', await compressImage(file, AVATAR_MAX_EDGE), { method: 'PUT' }),
    onSuccess: (profile) => {
      qc.setQueryData(qk.profile(), profile)
      void qc.invalidateQueries({ queryKey: qk.socialRoot() })
    },
  })
}

export function useRemoveAvatar() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => apiJson<Profile>('/api/user/profile/avatar', { method: 'DELETE' }),
    onSuccess: (profile) => {
      qc.setQueryData(qk.profile(), profile)
      void qc.invalidateQueries({ queryKey: qk.socialRoot() })
    },
  })
}

export function useUserEvents() {
  return useQuery({ queryKey: qk.events(), queryFn: () => apiJson<UserEvent[]>('/api/user/events') })
}

/** Streams the export to a download; the server forces `Content-Disposition: attachment`. */
export async function downloadGdprExport(): Promise<void> {
  const res = await authFetch('/api/user/gdpr-export')
  if (!res.ok) throw new Error('export_failed')
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = res.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] ?? 'finsksisu-export.json'
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
