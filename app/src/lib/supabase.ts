import { createClient } from '@supabase/supabase-js'

/**
 * The ONLY Supabase client in the frontend — used for `supabase.auth.*` and Realtime subscriptions
 * exclusively. Business data goes through `/api/*` (CLAUDE.md "Frontend Data Access").
 */
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

if (!url || !anonKey) {
  // Fail loud at boot rather than at the first auth call. app/.env (local) or the build-time
  // .env.production / .env.staging must define both.
  throw new Error('VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY must be set (see SETUP.md §3)')
}

export const supabase = createClient(url, anonKey)
