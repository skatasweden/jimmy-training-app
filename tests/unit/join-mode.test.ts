import { describe, it, expect } from 'vitest'
import { isJoinMode, JOIN_MODES } from '../../server/organization/create'
import { WRITABLE_FIELDS } from '../../server/organization/update'

/** The join_mode value set is the whole authorization surface of self-join — keep it closed. */
describe('join_mode', () => {
  it('accepts exactly invite | open', () => {
    expect([...JOIN_MODES]).toEqual(['invite', 'open'])
    expect(isJoinMode('invite')).toBe(true)
    expect(isJoinMode('open')).toBe(true)
  })
  it('rejects anything else, including look-alikes and non-strings', () => {
    for (const v of ['public', 'OPEN', 'Open ', '', null, undefined, 1, true, ['open'], { join_mode: 'open' }]) expect(isJoinMode(v)).toBe(false)
  })
  it('is on the PATCH allow-list (G5) next to name only — slug/created_by/deleted_at stay server-owned', () => {
    expect([...WRITABLE_FIELDS].sort()).toEqual(['join_mode', 'name'])
  })
})

describe('personal org', () => {
  it('slug helper is deterministic and matches the org slug CHECK', async () => {
    const { personalOrgSlug } = await import('../../server/organization/personal')
    const id = '9F8E7D6C-1234-4abc-9def-001122334455'
    expect(personalOrgSlug(id)).toBe('u-9f8e7d6c12344abc9def001122334455')
    expect(personalOrgSlug(id)).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  })
})
