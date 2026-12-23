import { useEffect } from 'react'

/**
 * Asks again when the window is clicked into. TanStack only listens to `visibilitychange`, and an
 * editor that stands beside Claude's window is never hidden. A read already on its way is kept.
 */
export function useFocusRefetch(refetch: (opts: { cancelRefetch: boolean }) => unknown, on: boolean) {
  useEffect(() => {
    if (!on) return
    const ask = () => void refetch({ cancelRefetch: false })
    window.addEventListener('focus', ask)
    return () => window.removeEventListener('focus', ask)
  }, [refetch, on])
}
