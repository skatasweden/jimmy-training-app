/**
 * The shape of a space row. One account = one space (spec 2026-11-22): the only organization
 * that is ever created is the personal one, by `ensurePersonalOrg()` in personal.ts — there is
 * no engine for creating any other.
 */

export const ORG_COLUMNS = 'id, name, slug, is_personal, created_by, created_at, updated_at'

export const ORG_NAME_MAX = 80

export interface OrgRow {
  id: string
  name: string
  slug: string
  is_personal: boolean
  created_by: string | null
  created_at: string
  updated_at: string
}
