import { createContext, useContext, type ReactNode } from 'react'
import { useParams } from 'react-router-dom'
import { useMyRole, useOrganization, type MemberRole, type Org } from '@/hooks/useOrganizations'
import { LoadingScreen } from '@/components/ProtectedRoute'
import { NotFoundPage } from '@/components/NotFoundPage'

/**
 * The URL owns the active organization (CLAUDE.md "URL-Scoped Organization Routing"): orgId is
 * read from `/o/:orgId/*`, never from storage. Membership + role come from the API; a 403/404
 * (not a member / no such org) renders the SAME NotFoundPage — reload never switches tenant.
 */
interface ActiveOrg {
  orgId: string
  org: Org
  role: MemberRole
}

const OrgContext = createContext<ActiveOrg | null>(null)

export function OrgProvider({ children }: { children: ReactNode }) {
  const { orgId } = useParams<{ orgId: string }>()
  const org = useOrganization(orgId)
  const role = useMyRole(orgId)

  if (!orgId) return <NotFoundPage />
  if (org.isLoading || role.isLoading) return <LoadingScreen />
  if (org.isError || role.isError || !org.data || !role.data) return <NotFoundPage />

  return <OrgContext.Provider value={{ orgId, org: org.data, role: role.data.role }}>{children}</OrgContext.Provider>
}

export function useActiveOrg(): ActiveOrg {
  const ctx = useContext(OrgContext)
  if (!ctx) throw new Error('useActiveOrg must be used under /o/:orgId (OrgProvider)')
  return ctx
}

/** Same as `useActiveOrg()` but returns `null` outside `/o/:orgId` — for chrome that serves both org-scoped and user-scoped pages (`AppShell`). */
export function useOptionalActiveOrg(): ActiveOrg | null {
  return useContext(OrgContext)
}
