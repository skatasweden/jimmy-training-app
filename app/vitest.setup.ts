import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'

// RTL auto-cleanup needs a global afterEach (globals is false), so register it explicitly.
afterEach(() => cleanup())

// jsdom does not implement scrolling; the shell scrolls to the top on every new page. A no-op keeps
// the test output free of "Not implemented: window.scrollTo" (tests that care spy on it).
if (typeof window !== 'undefined') window.scrollTo = (() => {}) as typeof window.scrollTo
