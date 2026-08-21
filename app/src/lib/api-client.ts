import { supabase } from './supabase'

/** Thrown when the request never reached the server (fetch rejected with a network `TypeError`). The UI shows `common:error.network` for it — see `apiErrorText()` in `api-errors.ts`. */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super('Network request failed', { cause })
    this.name = 'NetworkError'
  }
}

/** Verbs safe to repeat: a dropped connection on a read is retried ONCE; writes are never replayed (a POST that "never arrived" may still have arrived). */
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD'])
/** Pause before the single retry — long enough for a stale HTTP/2 connection to be dropped, short enough to be invisible. */
export const NETWORK_RETRY_DELAY_MS = 300

/** `fetch` rejects with a TypeError when the network fails (DNS, connection reset, offline). Anything else (AbortError, programming errors) is not ours to retry. */
function isNetworkFailure(err: unknown): boolean {
  return err instanceof TypeError
}

/**
 * authFetch — the one way the frontend calls the API. Relative `/api/...` only: the Worker serves
 * the SPA and the API on the SAME origin in dev and prod (docs/RUNTIME-PARITY.md), so there is no
 * API base URL anywhere. Adds the Supabase access token as a Bearer header when a session exists.
 * A network failure on an idempotent verb (GET/HEAD) is retried once after a short pause; a
 * network failure that persists — or one on a write — surfaces as `NetworkError`.
 */
export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  if (!input.startsWith('/')) {
    throw new Error(`authFetch expects a relative path such as /api/..., got: ${input}`)
  }
  const { data } = await supabase.auth.getSession()
  const headers = new Headers(init.headers)
  if (data.session?.access_token) headers.set('Authorization', `Bearer ${data.session.access_token}`)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const request: RequestInit = { ...init, headers }
  const method = (init.method ?? 'GET').toUpperCase()
  try {
    return await fetch(input, request)
  } catch (err) {
    if (!isNetworkFailure(err)) throw err
    if (!IDEMPOTENT_METHODS.has(method)) throw new NetworkError(err)
    await new Promise((resolve) => setTimeout(resolve, NETWORK_RETRY_DELAY_MS))
    try {
      return await fetch(input, request)
    } catch (again) {
      if (isNetworkFailure(again)) throw new NetworkError(again)
      throw again
    }
  }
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

/** authFetch + JSON body + uniform error. 204 resolves to undefined. Rejects with `ApiError` (server answered) or `NetworkError` (it did not). */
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
