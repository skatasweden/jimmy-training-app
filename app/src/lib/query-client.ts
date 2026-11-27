import { QueryClient } from '@tanstack/react-query'
import { ApiError } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'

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

/**
 * One QueryClient for the app: 60 s stale, 10 min gc, one retry (not on a 4xx).
 *
 * What is on screen is asked for again when the app is shown again (the phone app back from the
 * background, the browser tab in front again — TanStack listens to `visibilitychange`) once it is
 * older than the stale time. Without it a page kept the answer it got when it opened for as long
 * as it stayed open: a program Claude changed through the API, a session finished on the computer,
 * a follow accepted while the phone was locked — none of it showed (2026-11-27, Petter's feed).
 * A page that already shows its data keeps it when such a refresh fails (bad signal in the gym):
 * pages show an error only when they have nothing to show.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 10 * 60_000,
      retry: shouldRetry,
      refetchOnWindowFocus: true,
    },
  },
})

// What other people do — the feed, a profile, a post's likes and comments, the bell — is asked for
// again EVERY time the app is shown, however fresh: a follow request answered while you were in
// another app must be there when you come back, not a minute later. The Realtime ping on
// `notifications` (useUnreadNotifications) cannot cover it alone — a phone in the background
// drops the socket, and events sent meanwhile are not replayed.
queryClient.setQueryDefaults(qk.socialRoot(), { refetchOnWindowFocus: 'always' })
