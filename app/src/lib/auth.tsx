import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { authFetch } from './api-client'
import { queryClient } from './query-client'
import i18next from '@/locales'

/**
 * AuthProvider — the ONLY place the app talks to supabase.auth (CLAUDE.md "Frontend Data
 * Access"). Ported from keyholder's auth.tsx minus captcha / OTP-login / terms. Business state
 * never lives here; it exposes the session and the auth actions and posts the login/logout
 * audit events to /api/user.
 */
interface AuthState {
  session: Session | null
  user: User | null
  loading: boolean
}

interface AuthContextValue extends AuthState {
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>
  signUp: (email: string, password: string, displayName: string) => Promise<{ error: Error | null; needsConfirmation: boolean }>
  signOut: () => Promise<void>
  requestPasswordReset: (email: string) => Promise<void>
  updatePassword: (newPassword: string) => Promise<{ error: Error | null }>
}

const AuthContext = createContext<AuthContextValue | null>(null)

/** Where a signed-in account lands: Idag in its own space (spec 2026-11-22 §4.1). */
export function spaceLanding(spaceId: string): string {
  return `/o/${spaceId}/train`
}

/** GoTrue's `code` travels with the Error so pages can translate without parsing prose. */
class GoTrueCallError extends Error {
  readonly code?: string
  constructor(error: { message: string; code?: string }) {
    super(error.message)
    this.name = 'GoTrueCallError'
    this.code = error.code
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ session: null, user: null, loading: true })

  useEffect(() => {
    void supabase.auth.getSession().then(({ data: { session } }) => {
      setState({ session, user: session?.user ?? null, loading: false })
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setState({ session, user: session?.user ?? null, loading: false })
    })
    return () => subscription.unsubscribe()
  }, [])

  // The personal space exists from the first session (spec 2026-08-28 §1.2): idempotent safety
  // net — the backfill covers old accounts, this covers brand-new ones right after confirm.
  const userId = state.user?.id ?? null
  useEffect(() => {
    if (!userId) return
    authFetch('/api/user/personal-org', { method: 'POST' })
      .then(async (res) => {
        const body = res.ok ? ((await res.json().catch(() => null)) as { created?: boolean } | null) : null
        if (body?.created) void queryClient.invalidateQueries({ queryKey: ['orgs'] })
      })
      .catch(() => {})
  }, [userId])

  async function signIn(email: string, password: string) {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (!error) authFetch('/api/user/login-event', { method: 'POST' }).catch(() => {})
    return { error: error ? new GoTrueCallError(error) : null }
  }

  async function signUp(email: string, password: string, displayName: string) {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        // the language the sign-up page was shown in becomes the account's language
        data: { display_name: displayName.trim(), locale: i18next.resolvedLanguage },
        // Same origin by construction (one Worker) — GoTrue must have this origin allow-listed.
        emailRedirectTo: `${window.location.origin}/`,
      },
    })
    return { error: error ? new GoTrueCallError(error) : null, needsConfirmation: !error && !data.session }
  }

  async function signOut() {
    // The logout event must land before the token dies.
    await authFetch('/api/user/logout-event', { method: 'POST' }).catch(() => {})
    queryClient.clear()
    // scope 'local': this device only — never kick the user off their other devices.
    await supabase.auth.signOut({ scope: 'local' })
  }

  async function requestPasswordReset(email: string) {
    // Always "if the account exists we sent a mail" (spec §6) — the result is intentionally ignored.
    await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset-password` }).catch(() => {})
  }

  async function updatePassword(newPassword: string) {
    const { error } = await supabase.auth.updateUser({ password: newPassword })
    if (!error) authFetch('/api/user/password-changed-event', { method: 'POST' }).catch(() => {})
    return { error: error ? new GoTrueCallError(error) : null }
  }

  return (
    <AuthContext.Provider value={{ ...state, signIn, signUp, signOut, requestPasswordReset, updatePassword }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider')
  return ctx
}

/** Same as `useAuth()` but null outside an AuthProvider (the language picker on public pages). */
export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext)
}
