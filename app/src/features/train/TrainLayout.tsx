import { Outlet } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'

/**
 * Athlete surface: the shared `AppShell` around the mobile-first `max-w-[520px]` column. The bottom
 * bar shows Idag · Program · Favoriter · Historik + Meny (the way out — a coach who taps Träna is
 * never locked in). Targets ≥44px, text ≥14px, `100dvh`.
 */
export function TrainLayout() {
  return (
    <AppShell surface="train" column="narrow">
      <Outlet />
    </AppShell>
  )
}
