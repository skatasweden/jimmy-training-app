import { env, SELF } from 'cloudflare:test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { MemberRole } from '../../server/middleware/org-access'

/**
 * Integration fixtures against the SAME local Supabase the Worker uses (.dev.vars). Users are
 * created through the admin API (email confirmed) and signed in with the password grant to get a
 * real access token — the middleware under test verifies it with GoTrue, so nothing is faked.
 */
export const SUPABASE_URL = env.SUPABASE_URL
export const SERVICE_KEY = env.SUPABASE_SERVICE_KEY

const opts = { auth: { persistSession: false, autoRefreshToken: false } }
export const admin: SupabaseClient = createClient(SUPABASE_URL, SERVICE_KEY, opts)

export interface TestUser {
  id: string
  email: string
  token: string
  refreshToken: string
}

const PASSWORD = 'testpass-123456!'

export async function createTestUser(tag: string, displayName = tag): Promise<TestUser> {
  const email = `${tag}-${crypto.randomUUID().slice(0, 8)}@test.local`
  const created = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { display_name: displayName },
  })
  if (created.error || !created.data.user) throw new Error(`createTestUser(${tag}): ${created.error?.message}`)
  const signIn = await createClient(SUPABASE_URL, SERVICE_KEY, opts).auth.signInWithPassword({ email, password: PASSWORD })
  if (signIn.error || !signIn.data.session) throw new Error(`signIn(${tag}): ${signIn.error?.message}`)
  return {
    id: created.data.user.id,
    email,
    token: signIn.data.session.access_token,
    refreshToken: signIn.data.session.refresh_token,
  }
}

/**
 * Exercises live in ONE shared list (2026-11-22), so they do not disappear with a test's
 * organization. Remove the ones this user added — call it after the user's orgs are deleted, so
 * nothing references them any more (a row still in use is left alone by the FK).
 */
export async function deleteTestUser(id: string): Promise<void> {
  const { data } = await admin.from('exercises').select('id').eq('created_by', id)
  for (const row of data ?? []) await admin.from('exercises').delete().eq('id', row.id)
  await admin.auth.admin.deleteUser(id)
}

/**
 * Test seam: a TEAM organization (several members, roles) no longer has a product path — one
 * account = one space (spec 2026-11-22). The access-control tests still need two tenants and the
 * owner/coach/athlete roles the server enforces, so the fixture calls the same RPC the personal
 * space is created with, with the service role.
 */
export async function createOrgAs(user: TestUser, name: string): Promise<{ id: string; slug: string }> {
  const slug = `t-${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`
  const { data, error } = await admin.rpc('create_organization_with_owner', { p_name: name, p_slug: slug, p_user_id: user.id, p_is_personal: false })
  if (error || typeof data !== 'string') throw new Error(`createOrgAs(${name}): ${error?.message ?? 'no id'}`)
  return { id: data, slug }
}

/** Test seam: insert a membership directly with the service role (there is no product path that adds a member). */
export async function addMember(orgId: string, userId: string, role: MemberRole): Promise<void> {
  const { error } = await admin.from('organization_memberships').insert({ org_id: orgId, user_id: userId, role })
  if (error) throw new Error(`addMember: ${error.message}`)
}

export async function deleteOrg(orgId: string): Promise<void> {
  const { error } = await admin.from('organizations').delete().eq('id', orgId) // memberships cascade
  if (error) throw new Error(`deleteOrg: ${error.message}`)
}

export async function api(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  token: string | null,
  body?: unknown,
): Promise<Response> {
  const headers: Record<string, string> = {}
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  return SELF.fetch(`http://app.local${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

/** Storage cleanup for exercise media: removes every object of the given shared exercises. */
export async function purgeExerciseMedia(exerciseIds: string[]): Promise<void> {
  const bucket = admin.storage.from('exercise-media')
  const paths: string[] = []
  for (const id of exerciseIds.filter(Boolean)) {
    const { data: files } = await bucket.list(`shared/exercises/${id}`)
    for (const f of files ?? []) paths.push(`shared/exercises/${id}/${f.name}`)
  }
  if (paths.length > 0) await bucket.remove(paths)
}

/** Object names currently stored for one exercise (test assertions on replace/remove). */
export async function listExerciseObjects(exerciseId: string): Promise<string[]> {
  const { data } = await admin.storage.from('exercise-media').list(`shared/exercises/${exerciseId}`)
  return (data ?? []).map((f) => f.name)
}

/** Remove every cover object of an org (workouts + programs) — afterAll hygiene like purgeOrgMedia. */
export async function purgeOrgCovers(orgId: string): Promise<void> {
  const bucket = admin.storage.from('covers')
  const paths: string[] = []
  for (const folder of ['workouts', 'programs']) {
    const root = `orgs/${orgId}/${folder}`
    const { data: dirs } = await bucket.list(root)
    for (const d of dirs ?? []) {
      const { data: files } = await bucket.list(`${root}/${d.name}`)
      for (const f of files ?? []) paths.push(`${root}/${d.name}/${f.name}`)
    }
  }
  if (paths.length > 0) await bucket.remove(paths)
}

/** Object names stored for one workout/program cover (assertions on replace/remove/copy). */
export async function listCoverObjects(orgId: string, folder: 'workouts' | 'programs', id: string): Promise<string[]> {
  const { data } = await admin.storage.from('covers').list(`orgs/${orgId}/${folder}/${id}`)
  return (data ?? []).map((f) => f.name)
}

/** Raw-body request (media uploads): PUT bytes with an arbitrary Content-Type / Content-Length. */
export async function apiUpload(
  path: string,
  token: string | null,
  body: BodyInit | null,
  headers: Record<string, string> = {},
  method: 'PUT' | 'POST' = 'PUT',
): Promise<Response> {
  const h: Record<string, string> = { ...headers }
  if (token) h.Authorization = `Bearer ${token}`
  return SELF.fetch(`http://app.local${path}`, { method, headers: h, body })
}
