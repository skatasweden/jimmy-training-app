import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'

// RTL auto-cleanup needs a global afterEach (globals is false), so register it explicitly.
afterEach(() => cleanup())
