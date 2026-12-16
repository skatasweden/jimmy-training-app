import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { SELF } from 'cloudflare:test'
import { admin, api, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'
import { API_KEY_PREFIX } from '../../server/api-keys/generate'

interface LinkRecord { id: string; kind: string; label: string; scopes: string[]; user_id: string; revoked_at: string | null }
interface LinkBody { link: { key: string; record: LinkRecord } | null }

const MCP = 'http://app.local/api/v1/mcp'
const json = async <T,>(res: Response) => (await res.json()) as T

/** An MCP client with the link pasted as its address: initialize → 200, a dead link → 404. */
async function mcpInitialize(key: string): Promise<number> {
  const res = await SELF.fetch(`${MCP}/${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }),
  })
  await res.text()
  return res.status
}

/**
 * "Koppla din AI" (owner list 2026-12-16 §11): one connect link per account, copyable again any
 * day, replaced by "Skapa ny", stopped at once by "Radera"; desktop keys untouched; only the
 * signed-in owner ever reads it back.
 */
describe('/api/api-keys/:orgId/connect-link — connect your AI', () => {
  let erik: TestUser, other: TestUser
  let space: string, otherSpace: string
  let desktopKey: string

  beforeAll(async () => {
    ;[erik, other] = await Promise.all([createTestUser('cl-erik', 'Erik'), createTestUser('cl-other', 'Other')])
    space = (await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', erik.token))).org.id
    otherSpace = (await json<{ org: { id: string } }>(await api('POST', '/api/user/personal-org', other.token))).org.id
    desktopKey = (await json<{ key: string }>(await api('POST', `/api/api-keys/${space}`, erik.token, { label: 'Desktop', scopes: ['read', 'write'] }))).key
  })
  afterAll(async () => {
    await deleteOrg(space)
    await deleteOrg(otherSpace)
    await deleteTestUser(erik.id)
    await deleteTestUser(other.id)
  })

  it('no link yet → null', async () => {
    const res = await api('GET', `/api/api-keys/${space}/connect-link`, erik.token)
    expect(res.status).toBe(200)
    expect(await json<LinkBody>(res)).toEqual({ link: null })
  })

  let first: string
  it('create → a full-access link that answers on the MCP endpoint; reading it again later gives the same link', async () => {
    const res = await api('POST', `/api/api-keys/${space}/connect-link`, erik.token)
    expect(res.status).toBe(201)
    const { link } = await json<LinkBody>(res)
    expect(link!.key.startsWith(API_KEY_PREFIX)).toBe(true)
    expect(link!.record).toMatchObject({ kind: 'connect_link', scopes: ['read', 'write'], user_id: erik.id, revoked_at: null })
    expect(link!.record).not.toHaveProperty('raw_key')
    expect(link!.record).not.toHaveProperty('token_hash')
    first = link!.key
    expect(await mcpInitialize(first)).toBe(200)

    // "come back the next day": the same link again
    const again = await json<LinkBody>(await api('GET', `/api/api-keys/${space}/connect-link`, erik.token))
    expect(again.link!.key).toBe(first)
  })

  it('the key list (desktop page) shows the link as metadata only — never the raw key', async () => {
    const res = await api('GET', `/api/api-keys/${space}`, erik.token)
    const text = await res.text()
    expect(text).not.toContain(first)
    const { keys } = JSON.parse(text) as { keys: LinkRecord[] }
    expect(keys.filter((k) => k.kind === 'connect_link' && !k.revoked_at)).toHaveLength(1)
    expect(keys.find((k) => k.label === 'Desktop')!.kind).toBe('key')
  })

  it('only the owner reads it: another account gets the uniform membership denial, a key cannot call it', async () => {
    const res = await api('GET', `/api/api-keys/${space}/connect-link`, other.token)
    expect(res.status).toBe(403)
    expect(await res.text()).not.toContain(first)
    // the other account's own space has no link
    expect(await json<LinkBody>(await api('GET', `/api/api-keys/${otherSpace}/connect-link`, other.token))).toEqual({ link: null })
    // API keys are confined to /api/v1 — not even the link itself can read or rotate itself
    for (const k of [first, desktopKey]) {
      const r = await api('GET', `/api/api-keys/${space}/connect-link`, k)
      expect(r.status).toBe(403)
      expect(await r.text()).not.toContain(first)
    }
  })

  let second: string
  it('create new replaces the old: the old link stops answering at once, the new one works', async () => {
    const res = await api('POST', `/api/api-keys/${space}/connect-link`, erik.token)
    expect(res.status).toBe(201)
    second = (await json<LinkBody>(res)).link!.key
    expect(second).not.toBe(first)
    expect(await mcpInitialize(first)).toBe(404)
    expect(await mcpInitialize(second)).toBe(200)
    expect((await json<LinkBody>(await api('GET', `/api/api-keys/${space}/connect-link`, erik.token))).link!.key).toBe(second)
    // exactly one live link per account, and a revoked one keeps no raw key
    const { data } = await admin.from('api_keys').select('revoked_at, raw_key').eq('user_id', erik.id).eq('kind', 'connect_link')
    expect(data!.filter((r) => !r.revoked_at)).toHaveLength(1)
    for (const r of data!.filter((r) => r.revoked_at)) expect(r.raw_key).toBeNull()
  })

  it('delete stops it at once; deleting again is 404; the page is back to "no link"', async () => {
    const res = await api('DELETE', `/api/api-keys/${space}/connect-link`, erik.token)
    expect(res.status).toBe(200)
    expect(await mcpInitialize(second)).toBe(404)
    expect(await json<LinkBody>(await api('GET', `/api/api-keys/${space}/connect-link`, erik.token))).toEqual({ link: null })
    expect((await api('DELETE', `/api/api-keys/${space}/connect-link`, erik.token)).status).toBe(404)
  })

  it('keys made on the desktop page are untouched by all of it', async () => {
    expect(await mcpInitialize(desktopKey)).toBe(200)
    const { keys } = await json<{ keys: LinkRecord[] }>(await api('GET', `/api/api-keys/${space}`, erik.token))
    expect(keys.find((k) => k.label === 'Desktop')!.revoked_at).toBeNull()
  })

  it('the DB keeps one live link per account even if two inserts race', async () => {
    const created = await json<LinkBody>(await api('POST', `/api/api-keys/${space}/connect-link`, erik.token))
    const { error } = await admin.from('api_keys').insert({
      org_id: space, user_id: erik.id, label: 'race', kind: 'connect_link', token_hash: crypto.randomUUID(), token_prefix: 'fs_live_race00', scopes: ['read'], raw_key: 'x',
    })
    expect(error?.code).toBe('23505')
    expect(created.link).not.toBeNull()
  })
})
