import { describe, it, expect } from 'vitest'

/**
 * The workerd guard (docs/RUNTIME-PARITY.md §2.3): server/worker/tests are type-checked WITHOUT
 * @types/node, so a `node:*` import is a compile error. This file is the negative control's
 * anchor: scripts/check-node-guard.sh (run by `npm run check:node-guard` and by CI's
 * `tsc (server+worker)` job) temporarily drops a file importing `node:fs` next to this one and
 * asserts `tsc -p .` FAILS. If that ever passes, @types/node leaked into the root tsconfig.
 *
 * Do NOT add `import 'node:fs'` here permanently — the point is that it cannot exist in the tree.
 */
describe('workerd guard', () => {
  it('runtime has no Node globals either', () => {
    // `process` is polyfilled to a minimal object under nodejs_compat, but `require` is not a thing.
    expect(typeof (globalThis as Record<string, unknown>).require).toBe('undefined')
    expect(typeof navigator !== 'undefined' && navigator.userAgent).toMatch(/Cloudflare-Workers/)
  })
})
