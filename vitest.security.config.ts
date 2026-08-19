/**
 * The BLOCKING `security-unit` CI job — the tests/security subset, same workerd pool as
 * vitest.config.ts. Everything the access-control gate (docs/security/ACCESS-CONTROL-GATE.md)
 * requires as a regression test lives under tests/security/: cross-org denial, athlete self-scope,
 * uniform 401/403/404, invariant guards. A new route without its test here is not done.
 *
 * Glob include, not a frozen list: a new file under tests/security/ is picked up automatically, so
 * the gate cannot silently shrink (keyholder's lesson).
 */
import { defineConfig } from 'vitest/config'
import { cloudflareTest } from '@cloudflare/vitest-pool-workers'

export const INCLUDE = ['tests/security/**/*.test.ts']

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.toml' },
    }),
  ],
  test: {
    include: INCLUDE,
    testTimeout: 30_000,
    hookTimeout: 30_000, // beforeAll fixtures do the same API work as the tests (GoTrue sign-ins + seeding)
  },
})
