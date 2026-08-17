import { QueryClient } from '@tanstack/react-query'

/** One QueryClient for the app: 60 s stale, 10 min gc, one retry, no refetch on window focus. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 10 * 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})
