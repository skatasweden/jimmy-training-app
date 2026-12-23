import { describe, it, expect } from 'vitest'
import { OBJECT_REGISTRY } from '../../server/middleware/org-access'
import { EXPORTED_PERSONAL_TABLES } from '../../server/user/gdpr-export'

/**
 * JT-F007 guard: every athlete-owned kind in the registry (those with an ownerColumn) must be part
 * of the GDPR export. Adding a new owned kind without exporting it fails here.
 */
describe('GDPR export covers every athlete-owned table', () => {
  it('registry kinds with an ownerColumn are exported', () => {
    const owned = Object.values(OBJECT_REGISTRY).filter((k) => k.ownerColumn).map((k) => k.table)
    expect(owned.length).toBeGreaterThan(0)
    for (const table of owned) expect(EXPORTED_PERSONAL_TABLES, table).toContain(table)
  })
  it('the non-registry personal tables are listed too', () => {
    for (const t of ['user_profiles', 'organization_memberships', 'user_events', 'set_logs', 'workout_favorites', 'program_favorites']) expect(EXPORTED_PERSONAL_TABLES).toContain(t)
  })
})
