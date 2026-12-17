import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { SELF } from 'cloudflare:test'
import { admin, api, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'
import { API_KEY_PREFIX } from '../../server/api-keys/generate'

interface LinkRecord { id: string; kind: string; label: string; scopes: string[]; user_id: string; revoked_at: string | null }
interface LinkItem { key: string; record: LinkRecord }
interface LinkBody { link: LinkItem }
interface LinksBody { links: LinkItem[] }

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
 * "Koppla din AI" (owner list 2026-12-16 §11; several links since 2026-12-17): one link per AI,
 * each named, copyable again any day, each stopped at once by its own "Radera"; desktop keys
 * untouched; only the signed-in owner ever reads them back.
 */
describe('/api/api-keys/:orgId/connect-links — connect your AIs', () => {
  let erik: TestUser, other: TestUser
  let space: string, otherSpace: string
  let desktopKey: string
  const base = () => `/api/api-keys/${space}/connect-links`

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

  it('no link yet → an empty list', async () => {
    const res = await api('GET', base(), erik.token)
    expect(res.status).toBe(200)
    expect(await json<LinksBody>(res)).toEqual({ links: [] })
  })

  let first: LinkItem
  it('create → a full-access link with the default name that answers on the MCP endpoint; reading again later gives the same link', async () => {
    const res = await api('POST', base(), erik.token)
    expect(res.status).toBe(201)
    const { link } = await json<LinkBody>(res)
    expect(link.key.startsWith(API_KEY_PREFIX)).toBe(true)
    expect(link.record).toMatchObject({ kind: 'connect_link', label: 'Koppla din AI', scopes: ['read', 'write'], user_id: erik.id, revoked_at: null })
    expect(link.record).not.toHaveProperty('raw_key')
    expect(link.record).not.toHaveProperty('token_hash')
    first = link
    expect(await mcpInitialize(first.key)).toBe(200)
    const again = await json<LinksBody>(await api('GET', base(), erik.token))
    expect(again.links.map((l) => l.key)).toEqual([first.key])
  })

  let second: LinkItem
  it('a second link with its own name: both work, both are listed newest first', async () => {
    const res = await api('POST', base(), erik.token, { label: '  ChatGPT  ' })
    expect(res.status).toBe(201)
    second = (await json<LinkBody>(res)).link
    expect(second.record.label).toBe('ChatGPT')
    expect(await mcpInitialize(first.key)).toBe(200)
    expect(await mcpInitialize(second.key)).toBe(200)
    const { links } = await json<LinksBody>(await api('GET', base(), erik.token))
    expect(links.map((l) => l.record.label)).toEqual(['ChatGPT', 'Koppla din AI'])
    expect((await api('POST', base(), erik.token, { label: 'x'.repeat(101) })).status).toBe(400)
    expect((await api('POST', base(), erik.token, { label: 7 })).status).toBe(400)
  })

  it('the key list (desktop page) shows the links as metadata only — never the raw key', async () => {
    const res = await api('GET', `/api/api-keys/${space}`, erik.token)
    const text = await res.text()
    expect(text).not.toContain(first.key)
    const { keys } = JSON.parse(text) as { keys: LinkRecord[] }
    expect(keys.filter((k) => k.kind === 'connect_link' && !k.revoked_at)).toHaveLength(2)
    expect(keys.find((k) => k.label === 'Desktop')!.kind).toBe('key')
  })

  it('only the owner reads them: another account gets the uniform membership denial, a key cannot call it', async () => {
    const res = await api('GET', base(), other.token)
    expect(res.status).toBe(403)
    expect(await res.text()).not.toContain(first.key)
    expect(await json<LinksBody>(await api('GET', `/api/api-keys/${otherSpace}/connect-links`, other.token))).toEqual({ links: [] })
    // another account cannot delete Erik's link through its own space either
    expect((await api('DELETE', `/api/api-keys/${otherSpace}/connect-links/${first.record.id}`, other.token)).status).toBe(404)
    for (const k of [first.key, desktopKey]) {
      const r = await api('GET', base(), k)
      expect(r.status).toBe(403)
      expect(await r.text()).not.toContain(first.key)
    }
  })

  it('delete stops that one link at once, the other keeps working; deleting again is 404; a revoked link keeps no raw key', async () => {
    const res = await api('DELETE', `${base()}/${first.record.id}`, erik.token)
    expect(res.status).toBe(200)
    expect(await mcpInitialize(first.key)).toBe(404)
    expect(await mcpInitialize(second.key)).toBe(200)
    expect((await json<LinksBody>(await api('GET', base(), erik.token))).links.map((l) => l.key)).toEqual([second.key])
    expect((await api('DELETE', `${base()}/${first.record.id}`, erik.token)).status).toBe(404)
    expect((await api('DELETE', `${base()}/not-a-uuid`, erik.token)).status).toBe(404)
    const { data } = await admin.from('api_keys').select('revoked_at, raw_key').eq('user_id', erik.id).eq('kind', 'connect_link')
    for (const r of data!.filter((r) => r.revoked_at)) expect(r.raw_key).toBeNull()
  })

  it('keys made on the desktop page are untouched by all of it', async () => {
    expect(await mcpInitialize(desktopKey)).toBe(200)
    const { keys } = await json<{ keys: LinkRecord[] }>(await api('GET', `/api/api-keys/${space}`, erik.token))
    expect(keys.find((k) => k.label === 'Desktop')!.revoked_at).toBeNull()
  })
})
