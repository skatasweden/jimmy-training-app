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

/** Thrown by apiJson on a non-2xx answer. `code` is the server's fixed error string (G8: never prose); `body` the parsed envelope (some 409s carry an id, e.g. `session_in_progress` → `session_id`). */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly body?: unknown,
  ) {
    super(`API ${status}: ${code}`)
    this.name = 'ApiError'
  }
}

/** authFetch + JSON body + uniform error. 204 resolves to undefined. */
export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await authFetch(path, init)
  if (res.status === 204) return undefined as T
  const body = (await res.json().catch(() => null)) as unknown
  if (!res.ok) {
    const code = body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string' ? (body as { error: string }).error : 'unknown_error'
    throw new ApiError(res.status, code, body)
  }
  return body as T
}
