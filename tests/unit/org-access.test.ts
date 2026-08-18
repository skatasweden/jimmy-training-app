import { describe, it, expect } from 'vitest'
import { Hono } from 'hono'
import { fakeSupabase } from '../helpers/fake-supabase'
import {
  requireMembership, requireRole, requireSelfOrCoach, requireBoundOwnedObject, checkMembership,
  assertBelongsToOrg, assertAllBelongToOrg, pickAllowed, isSelfCredentialChange,
  OBJECT_DENIED_BODY, MEMBERSHIP_DENIED_BODY, type OrgVariables,
} from '../../server/middleware/org-access'
import type { AuthVariables } from '../../server/middleware/auth'

const ORG_A = '11111111-1111-1111-1111-111111111111'
const ORG_B = '22222222-2222-2222-2222-222222222222'
const OWNER = 'aaaaaaaa-0000-0000-0000-000000000001'
const ATHLETE = 'aaaaaaaa-0000-0000-0000-000000000002'
const OUTSIDER = 'aaaaaaaa-0000-0000-0000-000000000009'

const db = fakeSupabase({
  organization_memberships: [
    { id: 'm1', org_id: ORG_A, user_id: OWNER, role: 'owner' },
    { id: 'm2', org_id: ORG_A, user_id: ATHLETE, role: 'athlete' },
  ],
  organizations: [{ id: ORG_A }, { id: ORG_B }],
  program_assignments: [
    { id: 'as-own', org_id: ORG_A, athlete_user_id: ATHLETE },
    { id: 'as-owner', org_id: ORG_A, athlete_user_id: OWNER },
    { id: 'as-b', org_id: ORG_B, athlete_user_id: ATHLETE },
  ],
})

type Env = { Variables: AuthVariables & OrgVariables }

/** Build an app that pretends the auth wall already ran for `userId`. */
function appAs(userId: string | null) {
  const app = new Hono<Env>()
  app.use('*', async (c, next) => { c.set('userId', userId); c.set('userEmail', ''); c.set('authVia', userId ? 'jwt' : 'service'); await next() })
  app.get('/o/:orgId/any', requireMembership(db), (c) => c.json({ role: c.get('memberRole'), orgId: c.get('orgId') }))
  app.get('/o/:orgId/coach-only', requireMembership(db), requireRole('owner', 'coach'), (c) => c.json({ ok: true }))
  app.get('/o/:orgId/athletes/:athleteUserId', requireMembership(db), requireSelfOrCoach('athleteUserId'), (c) => c.json({ ok: true }))
  app.get('/o/:orgId/assignments/:assignmentId', requireMembership(db), requireBoundOwnedObject(db, 'assignment', 'assignmentId'), (c) => c.json({ owner: c.get('objectOwnerId') }))
  return app
}

describe('requireMembership (G2)', () => {
  it('member passes and gets role + orgId on context', async () => {
    const res = await appAs(OWNER).request(`/o/${ORG_A}/any`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ role: 'owner', orgId: ORG_A })
  })
  it('non-member → 403 uniform', async () => {
    const res = await appAs(OUTSIDER).request(`/o/${ORG_A}/any`)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual(MEMBERSHIP_DENIED_BODY)
  })
  it('member of A on B → 403 uniform (cross-org)', async () => {
    const res = await appAs(OWNER).request(`/o/${ORG_B}/any`)
    expect(res.status).toBe(403)
  })
  it('local service bypass (userId null) is treated as owner', async () => {
    const res = await appAs(null).request(`/o/${ORG_A}/any`)
    expect(await res.json()).toEqual({ role: 'owner', orgId: ORG_A })
  })
})

describe('requireRole (G4)', () => {
  it('owner passes, athlete 403 uniform', async () => {
    expect((await appAs(OWNER).request(`/o/${ORG_A}/coach-only`)).status).toBe(200)
    const res = await appAs(ATHLETE).request(`/o/${ORG_A}/coach-only`)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual(MEMBERSHIP_DENIED_BODY)
  })
})

describe('requireSelfOrCoach (G6)', () => {
  it('athlete reaches own resource, not another athlete\'s (404 uniform)', async () => {
    expect((await appAs(ATHLETE).request(`/o/${ORG_A}/athletes/${ATHLETE}`)).status).toBe(200)
    const res = await appAs(ATHLETE).request(`/o/${ORG_A}/athletes/${OWNER}`)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual(OBJECT_DENIED_BODY)
  })
  it('owner/coach reaches any athlete in the org', async () => {
    expect((await appAs(OWNER).request(`/o/${ORG_A}/athletes/${ATHLETE}`)).status).toBe(200)
  })
  it('the self comparison is case-insensitive (uuid semantics)', async () => {
    expect((await appAs(ATHLETE).request(`/o/${ORG_A}/athletes/${ATHLETE.toUpperCase()}`)).status).toBe(200)
  })
})

describe('requireBoundOwnedObject (G3 + G6, slice 6)', () => {
  it('athlete reaches own row (owner id on context), another athlete\'s row and a foreign-org row are 404 uniform', async () => {
    const own = await appAs(ATHLETE).request(`/o/${ORG_A}/assignments/as-own`)
    expect(own.status).toBe(200)
    expect(await own.json()).toEqual({ owner: ATHLETE })
    const other = await appAs(ATHLETE).request(`/o/${ORG_A}/assignments/as-owner`)
    expect(other.status).toBe(404)
    expect(await other.json()).toEqual(OBJECT_DENIED_BODY)
    // the athlete's OWN row in org B addressed inside org A: G3 bind fails first
    expect((await appAs(ATHLETE).request(`/o/${ORG_A}/assignments/as-b`)).status).toBe(404)
    expect((await appAs(ATHLETE).request(`/o/${ORG_A}/assignments/missing`)).status).toBe(404)
  })
  it('owner/coach reaches every row of the org but not a foreign one; local bypass counts as coach', async () => {
    expect((await appAs(OWNER).request(`/o/${ORG_A}/assignments/as-own`)).status).toBe(200)
    expect((await appAs(OWNER).request(`/o/${ORG_A}/assignments/as-b`)).status).toBe(404)
    expect((await appAs(null).request(`/o/${ORG_A}/assignments/as-own`)).status).toBe(200)
  })
  it('refuses to be built for a kind without an owner column', () => {
    expect(() => requireBoundOwnedObject(db, 'exercise', 'exerciseId')).toThrow()
  })
})

describe('checkMembership / assertBelongsToOrg (G3)', () => {
  it('checkMembership returns role or null; null userId → owner (local bypass)', async () => {
    expect(await checkMembership(db, OWNER, ORG_A)).toBe('owner')
    expect(await checkMembership(db, OUTSIDER, ORG_A)).toBeNull()
    expect(await checkMembership(db, null, ORG_A)).toBe('owner')
  })
  it('assertBelongsToOrg binds a membership row to its org, false for other org / unknown id', async () => {
    expect(await assertBelongsToOrg(db, 'membership', 'm2', ORG_A)).toBe(true)
    expect(await assertBelongsToOrg(db, 'membership', 'm2', ORG_B)).toBe(false)
    expect(await assertBelongsToOrg(db, 'membership', 'nope', ORG_A)).toBe(false)
    expect(await assertBelongsToOrg(db, 'organization', ORG_A, ORG_A)).toBe(true)
    expect(await assertBelongsToOrg(db, 'organization', ORG_A, ORG_B)).toBe(false)
  })
  it('assertAllBelongToOrg is all-or-nothing and fails closed on empty', async () => {
    expect(await assertAllBelongToOrg(db, 'membership', ['m1', 'm2'], ORG_A)).toBe(true)
    expect(await assertAllBelongToOrg(db, 'membership', ['m1', 'nope'], ORG_A)).toBe(false)
    expect(await assertAllBelongToOrg(db, 'membership', [], ORG_A)).toBe(false)
  })
})

describe('pickAllowed (G5) / isSelfCredentialChange (G7)', () => {
  it('copies only allow-listed keys', () => {
    expect(pickAllowed({ name: 'x', org_id: 'evil', role: 'owner' }, ['name'])).toEqual({ name: 'x' })
    expect(pickAllowed({}, new Set(['name']))).toEqual({})
  })
  it('self check is case-insensitive and false on missing ids', () => {
    expect(isSelfCredentialChange('AB0A', 'ab0a')).toBe(true)
    expect(isSelfCredentialChange('a', 'b')).toBe(false)
    expect(isSelfCredentialChange(null, 'b')).toBe(false)
  })
})
