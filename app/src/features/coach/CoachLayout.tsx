import { Outlet } from 'react-router-dom'
import { PageColumn } from '@/components/shell/AppShell'

/** The builders (Bygg: programs, workouts, exercises, API) — the wide column inside the shared chrome. Desktop-only in the nav. */
export function CoachLayout() {
  return (
    <PageColumn column="wide">
      <Outlet />
    </PageColumn>
  )
}
