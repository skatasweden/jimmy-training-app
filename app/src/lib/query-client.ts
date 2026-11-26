import { QueryClient } from '@tanstack/react-query'
import { ApiError } from '@/lib/api-client'

/**
 * One retry — but never for an answer that will not change: a 4xx (404 not found, 403, 400) is the
 * server's verdict, and retrying it only shows the same error twice (and a second console line).
 * 401 (a token being refreshed), 408 and 429 are worth the one retry.
 */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= 1) return false
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return [401, 408, 429].includes(error.status)
  return true
}

/** One QueryClient for the app: 60 s stale, 10 min gc, one retry (not on a 4xx), no refetch on window focus. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 10 * 60_000,
      retry: shouldRetry,
      refetchOnWindowFocus: false,
    },
  },
})
