/**
 * Favourite programs (spec 2026-12-23 §F): a star on a program of your own or on a public one.
 * What may be seen is decided by ONE read, server/explore/read.ts `readVisiblePrograms`: a program
 * that is no longer public, or was deleted, drops out of the list and cannot be starred. Removing
 * a star is always allowed (cleanup). Both writes are idempotent; the row is the person's own.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { isUuid } from '../assignment/validate.js'
import { readVisiblePrograms } from '../explore/read.js'
import type { ExploreProgramSummaryDto } from '../explore/shared.js'
import { FAVORITES_LIMIT } from './read.js'
import type { ToggleResult } from './toggle.js'

export interface ProgramFavoriteDto {
  program_id: string
  created_at: string
  /** true = a program in your own space (it may be private); false = somebody else's public one. */
  own: boolean
  program: ExploreProgramSummaryDto
}

/** null on a DB error (route answers 500). Ordered by program name, like the favourite workouts. */
export async function listMyProgramFavorites(supabase: SupabaseClient, orgId: string, userId: string): Promise<ProgramFavoriteDto[] | null> {
  const { data, error } = await supabase
    .from('program_favorites')
    .select('program_id, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(FAVORITES_LIMIT)
  if (error) {
    console.error('[favorites] program list failed', error.message)
    return null
  }
  const starredAt = new Map((data ?? []).map((f) => [f.program_id as string, f.created_at as string]))
  const programs = await readVisiblePrograms(supabase, [...starredAt.keys()], orgId)
  return programs && programs
    .map((p) => ({ program_id: p.id, created_at: starredAt.get(p.id)!, own: p.creator.org_id === orgId, program: p }))
    .sort((a, b) => a.program.name.localeCompare(b.program.name, 'sv'))
}

export async function addProgramFavorite(supabase: SupabaseClient, orgId: string, userId: string, programId: string): Promise<ToggleResult> {
  if (!isUuid(programId)) return { ok: false, status: 404, error: 'not_found' }
  const visible = await readVisiblePrograms(supabase, [programId], orgId)
  if (!visible) return { ok: false, status: 500, error: 'update_failed' }
  if (visible.length === 0) return { ok: false, status: 404, error: 'not_found' }
  const { error } = await supabase.from('program_favorites').upsert({ user_id: userId, program_id: programId }, { onConflict: 'user_id,program_id', ignoreDuplicates: true })
  if (error) {
    console.error('[favorites] program add failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  return { ok: true }
}

export async function removeProgramFavorite(supabase: SupabaseClient, userId: string, programId: string): Promise<ToggleResult> {
  if (!isUuid(programId)) return { ok: false, status: 404, error: 'not_found' }
  const { error } = await supabase.from('program_favorites').delete().eq('user_id', userId).eq('program_id', programId)
  if (error) {
    console.error('[favorites] program remove failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  return { ok: true }
}
