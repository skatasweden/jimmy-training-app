import type { RealtimePostgresChangesPayload } from '@supabase/supabase-js'
import { supabase } from './supabase'

/**
 * Realtime helpers — the ONLY place the frontend subscribes to `postgres_changes` (CLAUDE.md
 * "Database Lint & Realtime Conventions"). A subscription only ever INVALIDATES a query; the data
 * itself is read again through `/api/*`.
 *
 * `onUserTableChange` is the user-scoped variant (spec 2026-11-26 social §5.3 — the notification
 * badge): rows that belong to ONE person through `column` (e.g. `notifications.recipient_id`).
 * INSERT and UPDATE are subscribed separately WITH the filter (Realtime checks the table's RLS
 * SELECT policy before sending a row). DELETE is subscribed WITHOUT a filter: a DELETE event only
 * carries the primary key, so a filtered DELETE (or a filtered `*`) subscription errors and
 * silently drops the invalidation. A foreign DELETE just causes one harmless refetch.
 */
export function onUserTableChange(
  table: string,
  column: string,
  userId: string,
  onChange: (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => void,
): () => void {
  const filter = `${column}=eq.${userId}`
  const channel = supabase
    .channel(`user:${table}:${userId}:${Math.random().toString(36).slice(2, 10)}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table, filter }, onChange)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table, filter }, onChange)
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table }, onChange)
    .subscribe()
  return () => {
    void supabase.removeChannel(channel)
  }
}
