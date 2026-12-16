import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { SELF } from 'cloudflare:test'
import { api, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

const json = async <T>(r: Response) => (await r.json()) as T
type Summary = { id: string; kind: string; own: boolean; name: string; status: string; levels: string[]; items: number }
type GapItem = { id: string; ability_key: string; value: number | null; status_vs_target: string; shortfall: number | null; weighted: number | null; target_value: number }
type Gap = { level: string; items: GapItem[]; focus: string[]; tested: number; not_tested: number; met_share: number | null; note: string }

/**
 * Requirement profiles (the owner's list 2026-12-16 §6): the app's profiles are read-only and
 * marked as drafts; a copy is the person's own; the gap compares approved values only, the
 * weaker side of a sided test, never counts "not tested" as zero, and leads with three focus items.
 */
describe('requirement profiles', () => {
  let alva: TestUser, bo: TestUser
  let orgId: string, boOrg: string, moguls: Summary, copyId: string
  const orgs: string[] = []

  beforeAll(async () => {
    ;[alva, bo] = await Promise.all([createTestUser('rp-alva'), createTestUser('rp-bo')])
    const space = async (u: TestUser) => (await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', u.token))).org.id
    orgId = await space(alva)
    boOrg = await space(bo)
    orgs.push(orgId, boOrg)
  })
  afterAll(async () => {
    for (const id of orgs) await deleteOrg(id)
    await Promise.all([alva, bo].map((u) => deleteTestUser(u.id)))
  })

  it('lists the app\'s profiles (drafts, read-only) with their levels', async () => {
    const { profiles } = await json<{ profiles: Summary[] }>(await api('GET', `/api/abilities/${orgId}/profiles`, alva.token))
    moguls = profiles.find((p) => p.name === 'Puckelpist')!
    expect(moguls).toMatchObject({ kind: 'system', own: false, status: 'draft' })
    expect(moguls.levels).toEqual(['starter', 'recreational', 'competitive'])
    expect(profiles.some((p) => p.name === 'Klättring')).toBe(true)
    expect((await api('PATCH', `/api/abilities/${orgId}/profiles/${moguls.id}`, alva.token, { name: 'x' })).status).toBe(404)
  })

  it('the gap: nothing tested → no score, every item "not tested"; then the weaker side and the focus', async () => {
    let gap = await json<Gap>(await api('GET', `/api/abilities/${orgId}/profiles/${moguls.id}?level=competitive`, alva.token))
    expect(gap.level).toBe('competitive')
    expect(gap.tested).toBe(0)
    expect(gap.met_share).toBeNull()
    expect(gap.items.every((i) => i.status_vs_target === 'not_tested' && i.shortfall === null)).toBe(true)
    expect(gap.note).toBe('physical_prerequisites_not_skill')

    await api('POST', `/api/abilities/${orgId}/tests`, alva.token, { ability: 'vertical_jump_cm', value: 44 }) // target 55 → 20 % short, weight 5
    await api('POST', `/api/abilities/${orgId}/tests`, alva.token, { ability: 'knee_to_wall_cm', left: 8, right: 13 }) // weaker side 8 vs 12
    await api('POST', `/api/abilities/${orgId}/tests`, alva.token, { ability: 'single_leg_stance_s', left: 60, right: 50 }) // 50 ≥ 45 met
    gap = await json<Gap>(await api('GET', `/api/abilities/${orgId}/profiles/${moguls.id}?level=competitive`, alva.token))
    const by = (k: string) => gap.items.find((i) => i.ability_key === k)!
    expect(by('vertical_jump_cm')).toMatchObject({ value: 44, status_vs_target: 'gap', shortfall: 0.2, weighted: 1 })
    expect(by('knee_to_wall_cm')).toMatchObject({ value: 8, status_vs_target: 'gap' })
    expect(by('single_leg_stance_s')).toMatchObject({ value: 50, status_vs_target: 'met', shortfall: 0 })
    expect(gap.tested).toBe(3)
    // knee to wall 4/12 = 33 % short × weight 4 = 1.33 beats the jump's 20 % × 5 = 1.0
    expect(gap.focus).toEqual([by('knee_to_wall_cm').id, by('vertical_jump_cm').id])
    expect(gap.focus).toHaveLength(2)
    expect((await api('GET', `/api/abilities/${orgId}/profiles/${moguls.id}?level=pro`, alva.token)).status).toBe(400)
  })

  it('a copy is the person\'s own: change it, replace its targets, delete it; nobody else sees it', async () => {
    const copy = await api('POST', `/api/abilities/${orgId}/profiles/${moguls.id}/copy`, alva.token)
    expect(copy.status).toBe(201)
    const c = await json<Summary & { items_list: unknown[] }>(copy)
    copyId = c.id
    expect(c).toMatchObject({ kind: 'user', own: true, status: 'draft', items: moguls.items })
    expect((await api('PATCH', `/api/abilities/${orgId}/profiles/${copyId}`, alva.token, { name: 'Min puckel', status: 'approved' })).status).toBe(200)
    // own names of the levels (a climbing grade band), checked
    const named = await json<Summary & { level_names: Record<string, string> }>(await api('PATCH', `/api/abilities/${orgId}/profiles/${copyId}`, alva.token, { level_names: { starter: 'V0–V2', recreational: ' V3–V5 ' } }))
    expect(named.level_names).toEqual({ starter: 'V0–V2', recreational: 'V3–V5' })
    expect((await api('PATCH', `/api/abilities/${orgId}/profiles/${copyId}`, alva.token, { level_names: { pro: 'V10' } })).status).toBe(400)
    const replaced = await json<Summary>(await api('PUT', `/api/abilities/${orgId}/profiles/${copyId}/items`, alva.token, {
      items: [{ ability_key: 'vertical_jump_cm', level: 'recreational', target_value: 40, weight: 5 }],
    }))
    expect(replaced).toMatchObject({ name: 'Min puckel', status: 'approved', items: 1, levels: ['recreational'] })
    const bad = await api('PUT', `/api/abilities/${orgId}/profiles/${copyId}/items`, alva.token, { items: [{ ability_key: 'one_rm_kg', level: 'elite', target_value: 1.5, per_body_weight: true }] })
    expect(bad.status).toBe(400)
    expect((await api('GET', `/api/abilities/${boOrg}/profiles/${copyId}`, bo.token)).status).toBe(404)
    const { profiles } = await json<{ profiles: Summary[] }>(await api('GET', `/api/abilities/${boOrg}/profiles`, bo.token))
    expect(profiles.some((p) => p.id === copyId)).toBe(false)
    expect((await api('DELETE', `/api/abilities/${orgId}/profiles/${copyId}`, alva.token)).status).toBe(200)
    expect((await api('GET', `/api/abilities/${orgId}/profiles/${copyId}`, alva.token)).status).toBe(404)
  })

  it('the open API reads the gap', async () => {
    const { key } = await json<{ key: string }>(await api('POST', `/api/api-keys/${orgId}`, alva.token, { label: 'rp', scopes: ['read', 'write'] }))
    const r = await SELF.fetch(`http://localhost/api/v1/requirement-profiles/${moguls.id}/gap?level=competitive`, { headers: { Authorization: `Bearer ${key}` } })
    expect(r.status).toBe(200)
    expect((await json<{ data: Gap }>(r)).data.focus.length).toBe(2)
  })
})
