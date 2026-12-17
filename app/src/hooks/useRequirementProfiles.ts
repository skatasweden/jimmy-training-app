import { useAbilityCatalog as useTestsCatalog } from './useAbilityTests'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import type { Translations } from '@/lib/content-name'

/**
 * Requirement profiles (server/ability/profiles.ts): what a sport asks of the body, per level, and
 * the person's gap to it. Everything is worked out by the server — the gap, the focus, the share
 * met; the pages only show it. Keys live under ['org', orgId, 'profiles'] so one invalidation after
 * any write refreshes the list, the gaps and the editor.
 */

export const PROFILE_LEVELS = ['starter', 'recreational', 'competitive', 'elite'] as const
export type ProfileLevel = (typeof PROFILE_LEVELS)[number]
export const PROFILE_SOURCES = ['research', 'coach', 'ai'] as const
export type ProfileSource = (typeof PROFILE_SOURCES)[number]

export interface ProfileSummary {
  id: string
  kind: 'system' | 'user'
  /** Your own — never styled like the app's own profiles. */
  own: boolean
  name: string
  description: string | null
  translations: Translations
  /** draft = the targets are not reviewed yet. */
  status: 'draft' | 'approved'
  copied_from: string | null
  levels: ProfileLevel[]
  /** The profile's own names of its levels (a climbing grade band); a missing one = the app's word. */
  level_names: Partial<Record<ProfileLevel, string>>
  items: number
  updated_at: string
}

export interface ProfileItem {
  id: string
  ability_key: string
  exercise: { id: string; name: string; translations: Translations } | null
  per_body_weight: boolean
  level: ProfileLevel
  target_value: number | null
  weight: number
  source: ProfileSource
  source_note: string | null
  sex: 'any' | 'female' | 'male'
  age_min: number | null
  age_max: number | null
  status: 'draft' | 'approved'
}

export interface GapItem extends ProfileItem {
  unit: string
  better: 'higher' | 'lower'
  sided: boolean
  /** The value compared (the side with the lower result for a sided ability). null = not tested. */
  value: number | null
  measured_on: string | null
  status_vs_target: 'met' | 'gap' | 'not_tested' | 'no_target'
  shortfall: number | null
  weighted: number | null
}

export interface ProfileGap {
  profile: ProfileSummary
  level: ProfileLevel
  items: GapItem[]
  /** Up to three item ids, the biggest weighted gap first. */
  focus: string[]
  met_share: number | null
  tested: number
  not_tested: number
  note: 'physical_prerequisites_not_skill'
}

export type ProfileWithItems = ProfileSummary & { items_list: ProfileItem[] }

/** One item as PUT /profiles/:id/items takes it. */
export interface ProfileItemInput {
  ability_key: string
  exercise_id?: string | null
  per_body_weight?: boolean
  level: ProfileLevel
  target_value: number | null
  weight: number
  source: ProfileSource
  source_note?: string | null
  sex?: 'any' | 'female' | 'male'
  age_min?: number | null
  age_max?: number | null
  status?: 'draft' | 'approved'
}

export interface ProfileMetaInput {
  name?: string
  description?: string | null
  status?: 'draft' | 'approved'
}

/** One entry of the ability catalog (GET /api/abilities/:orgId/catalog) — what the profile pages need of it. */
export interface CatalogAbility {
  key: string
  category: string
  unit: string
  better: 'higher' | 'lower'
  sided: boolean
  per_exercise: boolean
  is_standard: boolean
  min: number
  max: number
  decimals: number
  texts: Record<string, { name: string; instructions: string }>
  own: boolean
  current: { value: number | null; left: number | null; right: number | null; measured_on: string | null } | null
}

export const OWN_TEST_CATEGORIES = ['strength', 'endurance', 'explosiveness', 'mobility', 'balance', 'coordination'] as const
export type OwnTestCategory = (typeof OWN_TEST_CATEGORIES)[number]
export interface OwnTestInput {
  name: string
  category: OwnTestCategory
  unit: string
  better: 'higher' | 'lower'
  sided: boolean
  min: number
  max: number
  decimals?: 0 | 1 | 2
}

const root = (orgId: string) => ['org', orgId, 'profiles'] as const
export const profileKeys = {
  root,
  list: (orgId: string) => [...root(orgId), 'list'] as const,
  gap: (orgId: string, id: string, level: string | null) => [...root(orgId), 'gap', id, level ?? 'default'] as const,
  items: (orgId: string, id: string) => [...root(orgId), 'items', id] as const,
  catalog: (orgId: string) => ['org', orgId, 'ability-catalog'] as const,
}

const base = (orgId: string) => `/api/abilities/${orgId}`

export function useProfiles(orgId: string | undefined) {
  return useQuery({
    queryKey: profileKeys.list(orgId ?? ''),
    queryFn: () => apiJson<{ profiles: ProfileSummary[] }>(`${base(orgId!)}/profiles`).then((r) => r.profiles),
    enabled: !!orgId,
  })
}

/** The gap at one level (null = the profile's lowest level). Always fresh: abilities change elsewhere. */
export function useProfileGap(orgId: string | undefined, id: string | undefined, level: ProfileLevel | null) {
  return useQuery({
    queryKey: profileKeys.gap(orgId ?? '', id ?? '', level),
    queryFn: () => apiJson<ProfileGap>(`${base(orgId!)}/profiles/${id}${level ? `?level=${level}` : ''}`),
    enabled: !!orgId && !!id,
    staleTime: 0,
    // switching level keeps the page in place until the new level answers (never another profile's)
    placeholderData: (prev: ProfileGap | undefined) => (prev?.profile.id === id ? prev : undefined),
  })
}

export function useProfileItems(orgId: string | undefined, id: string | undefined) {
  return useQuery({
    queryKey: profileKeys.items(orgId ?? '', id ?? ''),
    queryFn: () => apiJson<ProfileWithItems>(`${base(orgId!)}/profiles/${id}/items`),
    enabled: !!orgId && !!id,
  })
}

/** Every ability described once — THE catalog query (`useAbilityTests.ts`), shared cache, typed for the profile pages. */
export function useAbilityCatalog(orgId: string | undefined) {
  return useTestsCatalog(orgId) as unknown as ReturnType<typeof useQuery<CatalogAbility[]>>
}

function useProfileWrite<P, R>(orgId: string, request: (p: P) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: request,
    onSuccess: () => qc.invalidateQueries({ queryKey: profileKeys.root(orgId) }),
  })
}

export function useCreateProfile(orgId: string) {
  return useProfileWrite(orgId, (body: ProfileMetaInput & { name: string; items?: ProfileItemInput[] }) =>
    apiJson<ProfileWithItems>(`${base(orgId)}/profiles`, { method: 'POST', body: JSON.stringify(body) }))
}

/** Save an own profile: the whole item list (PUT), then the name, description and status (PATCH). */
export function useSaveProfile(orgId: string) {
  return useProfileWrite(orgId, async (p: { id: string; meta: ProfileMetaInput; items: ProfileItemInput[] }) => {
    await apiJson<ProfileWithItems>(`${base(orgId)}/profiles/${p.id}/items`, { method: 'PUT', body: JSON.stringify({ items: p.items }) })
    return apiJson<ProfileWithItems>(`${base(orgId)}/profiles/${p.id}`, { method: 'PATCH', body: JSON.stringify(p.meta) })
  })
}

export function useCopyProfile(orgId: string) {
  return useProfileWrite(orgId, (id: string) => apiJson<ProfileWithItems>(`${base(orgId)}/profiles/${id}/copy`, { method: 'POST' }))
}

export function useDeleteProfile(orgId: string) {
  return useProfileWrite(orgId, (id: string) => apiJson<{ id: string; deleted: true }>(`${base(orgId)}/profiles/${id}`, { method: 'DELETE' }))
}

/** A test of your own, for a profile of your own; it joins the catalog. */
export function useCreateOwnTest(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: OwnTestInput) => apiJson<CatalogAbility>(`${base(orgId)}/tests/own`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: (made) => {
      qc.setQueryData<CatalogAbility[]>(profileKeys.catalog(orgId), (old) => (old ? [...old.filter((a) => a.key !== made.key), made] : old))
      void qc.invalidateQueries({ queryKey: profileKeys.catalog(orgId) })
    },
  })
}
