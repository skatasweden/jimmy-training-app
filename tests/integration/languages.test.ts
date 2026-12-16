import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

type Ex = { id: string; name: string; name_en: string | null; translations: Record<string, { name: string; description?: string }> }

/**
 * Languages without a hardcoded list (2026-12-16): any language code on the profile, the sign-up
 * page's language on a new account, and the exercise in every language — written by anybody,
 * read with the fallback chosen → English → Swedish.
 */
describe('languages', () => {
  let owner: TestUser, other: TestUser
  let orgA: string, orgB: string
  let exId: string
  const stamp = crypto.randomUUID().slice(0, 6)

  beforeAll(async () => {
    ;[owner, other] = await Promise.all([createTestUser('lang-owner'), createTestUser('lang-other')])
    orgA = (await createOrgAs(owner, `LangA ${stamp}`)).id
    orgB = (await createOrgAs(other, `LangB ${stamp}`)).id
    const res = await api('POST', `/api/exercises/${orgA}`, owner.token, { name: `Knäböj ${stamp}`, name_en: `Back squat ${stamp}` })
    expect(res.status).toBe(201)
    exId = ((await res.json()) as Ex).id
  })
  afterAll(async () => {
    await deleteOrg(orgA); await deleteOrg(orgB)
    await deleteTestUser(owner.id); await deleteTestUser(other.id)
  })

  it('name_en is the English translation, read back in both shapes', async () => {
    const ex = (await (await api('GET', `/api/exercises/${orgA}/${exId}`, owner.token)).json()) as Ex
    expect(ex.name_en).toBe(`Back squat ${stamp}`)
    expect(ex.translations.en).toEqual({ name: `Back squat ${stamp}` })
  })

  it('anybody may add a translation; the names list and the search see it at once', async () => {
    const put = await api('PUT', `/api/exercises/${orgB}/${exId}/translations/fi`, other.token, { name: `Takakyykky ${stamp}` })
    expect(put.status).toBe(200)
    expect(((await put.json()) as Ex).translations.fi).toEqual({ name: `Takakyykky ${stamp}` })

    const names = (await (await api('GET', '/api/exercises/names', other.token)).json()) as Record<string, Record<string, string>>
    expect(names[exId]).toEqual({ sv: `Knäböj ${stamp}`, en: `Back squat ${stamp}`, fi: `Takakyykky ${stamp}` })

    const found = (await (await api('GET', `/api/exercises/${orgB}?q=takakyykky ${stamp}`, other.token)).json()) as Ex[]
    expect(found.map((e) => e.id)).toContain(exId)
  })

  it('Swedish is the original and cannot be written as a translation; a bad code says what to send', async () => {
    const sv = await api('PUT', `/api/exercises/${orgB}/${exId}/translations/sv`, other.token, { name: 'X' })
    expect(sv.status).toBe(400)
    expect(((await sv.json()) as { error: string }).error).toBe('original_language')
    const bad = await api('PUT', `/api/exercises/${orgB}/${exId}/translations/Finnish`, other.token, { name: 'X' })
    expect(bad.status).toBe(400)
    expect(((await bad.json()) as { message: string }).message).toMatch(/language code/)
  })

  it('removing a translation leaves English and Swedish; the owner\'s PATCH can replace every language at once', async () => {
    expect((await api('DELETE', `/api/exercises/${orgB}/${exId}/translations/fi`, other.token)).status).toBe(200)
    const patched = await api('PATCH', `/api/exercises/${orgA}/${exId}`, owner.token, { translations: { en: { name: `Squat ${stamp}` }, fi: { name: `Kyykky ${stamp}` } } })
    expect(patched.status).toBe(200)
    const ex = (await patched.json()) as Ex
    expect(ex.name_en).toBe(`Squat ${stamp}`)
    expect(ex.translations).toEqual({ en: { name: `Squat ${stamp}` }, fi: { name: `Kyykky ${stamp}` } })
  })

  it('/api/v1 has the same: names in every language, and translate', async () => {
    const minted = (await (await api('POST', `/api/api-keys/${orgB}`, other.token, { label: 'Claude', scopes: ['read', 'write'] })).json()) as { key: string }
    const res = await api('PUT', `/api/v1/exercises/${exId}/translations/fi`, minted.key, { name: `Kyykky ${stamp}`, description: 'Syvä.' })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { data: Ex }).data.translations.fi).toEqual({ name: `Kyykky ${stamp}`, description: 'Syvä.' })
    const names = (await (await api('GET', '/api/v1/exercises/names', minted.key)).json()) as { data: Record<string, Record<string, string>> }
    expect(names.data[exId]!.fi).toBe(`Kyykky ${stamp}`)
    const sv = await api('PUT', `/api/v1/exercises/${exId}/translations/sv`, minted.key, { name: 'X' })
    expect(sv.status).toBe(400)
    expect(((await sv.json()) as { message: string }).message).toMatch(/original/)
  })

  it('a profile takes any language code; a new account starts in the sign-up page\'s language', async () => {
    const fi = await api('PATCH', '/api/user/profile', other.token, { locale: 'fi' })
    expect(fi.status).toBe(200)
    expect(((await fi.json()) as { locale: string }).locale).toBe('fi')

    const email = `lang-new-${crypto.randomUUID().slice(0, 8)}@test.local`
    const created = await admin.auth.admin.createUser({ email, password: 'testpass-123456!', email_confirm: true, user_metadata: { display_name: 'Uusi', locale: 'fi' } })
    const id = created.data.user!.id
    const { data } = await admin.from('user_profiles').select('locale').eq('id', id).single()
    expect(data?.locale).toBe('fi')
    await deleteTestUser(id)
  })
})
