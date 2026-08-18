import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { roleLanding } from '@/lib/auth'
import { useActiveOrg } from '@/lib/org-context'
import type { MemberRole } from '@/hooks/useOrganizations'

/** UX only — the server enforces roles. An athlete on /coach is sent to /train, never shown a dead end. */
export function RoleGate({ roles, children }: { roles: MemberRole[]; children: ReactNode }) {
  const { orgId, role } = useActiveOrg()
  if (!roles.includes(role)) return <Navigate to={roleLanding(orgId, role)} replace />
  return <>{children}</>
}
