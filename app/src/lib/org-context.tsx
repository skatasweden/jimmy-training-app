import { createContext, useContext, type ReactNode } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { useMyRole, useOrganization, type MemberRole, type Org } from '@/hooks/useOrganizations'
import { LoadingScreen } from '@/components/ProtectedRoute'
import { NotFoundPage } from '@/components/NotFoundPage'

/**
 * The space behind `/o/:orgId/*`. One account = one space (spec 2026-11-22): the id in the URL
 * must be the signed-in account's own personal space. Anything else — an unknown id, somebody
 * else's space, an old team organization — goes back to `/`, which forwards to your own space.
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
  // a refresh that fails (no signal) keeps the space on screen: not found only when there is nothing
  if (!org.data || !role.data) return <NotFoundPage />
  if (!org.data.is_personal) return <Navigate to="/" replace />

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
