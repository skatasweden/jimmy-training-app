import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * A minimal chainable stand-in for the PostgREST builder, for UNIT tests of the middleware
 * primitives. `rows` is keyed by table; `.single()`/`.maybeSingle()` resolve the first row that
 * matches every `.eq()` filter; the awaited builder resolves all matches. Anything the primitives
 * do not call is not implemented on purpose — extend when a primitive grows.
 */
type Row = Record<string, unknown>

export function fakeSupabase(rows: Record<string, Row[]>): SupabaseClient {
  function from(table: string) {
    const filters: Array<[string, unknown]> = []
    let inFilter: [string, unknown[]] | null = null
    const matches = () =>
      (rows[table] ?? []).filter(
        (r) =>
          filters.every(([k, v]) => r[k] === v) &&
          (!inFilter || (inFilter[1] as unknown[]).includes(r[inFilter[0]])),
      )
    const builder = {
      select() { return builder },
      eq(k: string, v: unknown) { filters.push([k, v]); return builder },
      in(k: string, vs: unknown[]) { inFilter = [k, vs]; return builder },
      single() { const m = matches(); return Promise.resolve(m[0] ? { data: m[0], error: null } : { data: null, error: { message: 'no rows' } }) },
      maybeSingle() { const m = matches(); return Promise.resolve({ data: m[0] ?? null, error: null }) },
      then(resolve: (v: { data: Row[]; error: null }) => unknown) { return Promise.resolve({ data: matches(), error: null }).then(resolve) },
    }
    return builder
  }
  return { from } as unknown as SupabaseClient
}
