/**
 * ONE Vite config for the whole project (docs/RUNTIME-PARITY.md §2):
 *   - `root: app/` — the React SPA (index.html, src/, .env files, public/_headers)
 *   - @cloudflare/vite-plugin — runs worker/src/index.ts in workerd INSIDE `vite dev` (same origin,
 *     no proxy, no API port) and, on `vite build`, emits dist/client (assets) + dist/finsksisu-app
 *     (the Worker + a flattened wrangler.json) that `wrangler deploy` picks up via
 *     .wrangler/deploy/config.json.
 *
 * `CLOUDFLARE_ENV=staging vite build` bakes [env.staging] into the output (the environment is a
 * BUILD-time choice with this plugin — see the deploy skill).
 *
 * The inspector port is OFF unless VITE_INSPECTOR_PORT is set: several sessions run their own
 * dev server side by side (CLAUDE.md "Parallel Sessions") and a fixed inspector port collides.
 */
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { cloudflare } from '@cloudflare/vite-plugin'
import path from 'node:path'

const inspectorPort = process.env.VITE_INSPECTOR_PORT
  ? Number(process.env.VITE_INSPECTOR_PORT)
  : false

export default defineConfig({
  root: path.resolve(import.meta.dirname, 'app'),
  // Vite writes to <root>/dist by default; keep the artifact at the repo root instead so
  // `dist/client` + `dist/finsksisu-app` sit next to wrangler.toml (deploy skill, .gitignore).
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
  },
  plugins: [
    react(),
    cloudflare({
      configPath: path.resolve(import.meta.dirname, 'wrangler.toml'),
      inspectorPort,
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'app/src'),
    },
  },
  server: {
    host: '127.0.0.1',
    strictPort: true,
  },
})
