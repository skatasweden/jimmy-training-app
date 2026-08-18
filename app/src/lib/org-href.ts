import { useCallback } from 'react'
import { useActiveOrg } from './org-context'

/** Every org-scoped link/navigate goes through this — never a hand-built `/o/${id}` string in a page. */
export function useOrgHref(): (path: string) => string {
  const { orgId } = useActiveOrg()
  return useCallback((path: string) => `/o/${orgId}${path.startsWith('/') ? path : `/${path}`}`, [orgId])
}
