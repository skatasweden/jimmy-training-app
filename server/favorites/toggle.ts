/**
 * The toggle engines — idempotent, keyed on (org, caller, workout); never a favourite id. The
 * route has bound the workout to the org (requireBoundObject, G3); here the second lock: to STAR
 * a pass it must be LIVE (soft-deleted → uniform 404). Unstarring is always allowed (cleanup).
 * Self-only by construction: athlete_user_id = the caller (G6).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export type ToggleResult = { ok: true } | { ok: false; status: 404 | 500; error: 'not_found' | 'update_failed' }

async function isLiveWorkout(supabase: SupabaseClient, orgId: string, workoutId: string): Promise<boolean | null> {
  const { data, error } = await supabase.from('workouts').select('id').eq('id', workoutId).eq('org_id', orgId).is('deleted_at', null).maybeSingle()
  if (error) {
    console.error('[favorites] workout check failed', error.message)
    return null
  }
  return !!data
}

export async function addFavorite(supabase: SupabaseClient, orgId: string, userId: string, workoutId: string): Promise<ToggleResult> {
  const live = await isLiveWorkout(supabase, orgId, workoutId)
  if (live === null) return { ok: false, status: 500, error: 'update_failed' }
  if (!live) return { ok: false, status: 404, error: 'not_found' }
  const { error } = await supabase
    .from('workout_favorites')
    .upsert({ org_id: orgId, athlete_user_id: userId, workout_id: workoutId }, { onConflict: 'org_id,athlete_user_id,workout_id', ignoreDuplicates: true })
  if (error) {
    console.error('[favorites] add failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  return { ok: true }
}

export async function removeFavorite(supabase: SupabaseClient, orgId: string, userId: string, workoutId: string): Promise<ToggleResult> {
  const { error } = await supabase.from('workout_favorites').delete().eq('org_id', orgId).eq('athlete_user_id', userId).eq('workout_id', workoutId)
  if (error) {
    console.error('[favorites] remove failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  return { ok: true }
}
