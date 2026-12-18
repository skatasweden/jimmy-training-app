import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'

/**
 * The shell's chrome state (spec 2026-12-18 §4.1): `studio` is true while a builder studio is on
 * screen at `lg`+, and the AppShell folds its sidebar away for it. Set by `useStudioChrome` in a
 * layout effect (no sidebar flash) and reset when the studio unmounts — leaving, navigating or
 * resizing below `lg` gives the sidebar back. Without a provider (a test, a page outside the shell)
 * everything is a no-op.
 */
interface Chrome {
  studio: boolean
  setStudio: (on: boolean) => void
}

const ChromeContext = createContext<Chrome>({ studio: false, setStudio: () => {} })

export function ChromeProvider({ children }: { children: ReactNode }) {
  const [studio, setStudio] = useState(false)
  const value = useMemo(() => ({ studio, setStudio }), [studio])
  return <ChromeContext.Provider value={value}>{children}</ChromeContext.Provider>
}

export function useChrome(): { studio: boolean } {
  return useContext(ChromeContext)
}

/** While `active`: the shell is in studio mode (no sidebar, the build column without padding). */
export function useStudioChrome(active: boolean) {
  const { setStudio } = useContext(ChromeContext)
  useLayoutEffect(() => {
    if (!active) return
    setStudio(true)
    return () => setStudio(false)
  }, [active, setStudio])
}
