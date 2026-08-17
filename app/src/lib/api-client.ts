import { supabase } from './supabase'

/**
 * authFetch — the one way the frontend calls the API. Relative `/api/...` only: the Worker serves
 * the SPA and the API on the SAME origin in dev and prod (docs/RUNTIME-PARITY.md), so there is no
 * API base URL anywhere. Adds the Supabase access token as a Bearer header when a session exists.
 */
export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  if (!input.startsWith('/')) {
    throw new Error(`authFetch expects a relative path such as /api/..., got: ${input}`)
  }
  const { data } = await supabase.auth.getSession()
  const headers = new Headers(init.headers)
  if (data.session?.access_token) headers.set('Authorization', `Bearer ${data.session.access_token}`)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  return fetch(input, { ...init, headers })
}
