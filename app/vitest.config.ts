/**
 * App (frontend) unit tests — plain vitest in jsdom. Separate from the workerd pool in the root
 * vitest.config.ts. Run with `npm run test:app`. Tests live under app/src/**\/*.test.{ts,tsx}.
 */
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'node:path'

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    globals: false,
    setupFiles: ['./vitest.setup.ts'],
    env: {
      VITE_SUPABASE_URL: 'http://127.0.0.1:54621',
      VITE_SUPABASE_ANON_KEY: 'test-anon-key',
    },
  },
})
