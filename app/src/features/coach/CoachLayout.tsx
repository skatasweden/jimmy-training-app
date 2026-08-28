import { Outlet } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { AppShell, orgLabel } from '@/components/shell/AppShell'

/**
 * Coach dashboard: the shared `AppShell` (paper sidebar ≥ lg, bottom bar + Meny below) around the
 * start page's wide column. Nav lives in `components/shell/nav-tree.ts` — never here.
 */
export function CoachLayout() {
  const { t } = useTranslation('org')
  const { org } = useActiveOrg()
  return (
    <AppShell surface="coach" column="wide">
      <p className="eyebrow eyebrow--faint mb-6 hidden lg:inline-block">{orgLabel(t, org)}</p>
      <Outlet />
    </AppShell>
  )
}
