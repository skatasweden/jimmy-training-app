import { Outlet } from 'react-router-dom'
import { PageColumn } from '@/components/shell/AppShell'

/** Training (Idag · Program · Favoriter · Flöde · Historik · Förmåga) — the phone-first `max-w-[520px]` column inside the shared chrome. Targets ≥44px, text ≥14px. */
export function TrainLayout() {
  return (
    <PageColumn column="narrow">
      <Outlet />
    </PageColumn>
  )
}
