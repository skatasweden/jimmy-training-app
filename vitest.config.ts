/**
 * Server tests run INSIDE workerd via @cloudflare/vitest-pool-workers (the `cloudflareTest` Vite
 * plugin, vitest 4 API) — the same runtime as `vite dev` and production. Bindings come from
 * wrangler.toml; local secrets from .dev.vars (SUPABASE_URL etc. — SETUP.md §3).
 * `import { SELF } from 'cloudflare:test'` gives a fetcher that goes through worker/src/index.ts,
 * so integration tests exercise the real entry.
 *
 * Only tests/** is collected here. App (jsdom) tests live under app/ with their own config
 * (`npm run test:app`); the security-unit subset is vitest.security.config.ts.
 */
import { defineConfig } from 'vitest/config'
import { cloudflareTest } from '@cloudflare/vitest-pool-workers'

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.toml' },
    }),
  ],
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000, // beforeAll fixtures do the same API work as the tests (GoTrue sign-ins + seeding)
  },
})
