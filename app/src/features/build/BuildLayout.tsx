import { Outlet } from 'react-router-dom'
import { PageColumn } from '@/components/shell/AppShell'
import { FieldTone } from '@/components/ui/Field'

/** Skapa (2026-12-17): the builders in the phone column — wider on a computer so the exercise gallery gets its columns. */
export function BuildLayout() {
  return (
    <FieldTone.Provider value="soft">
      <PageColumn column="build">
        <Outlet />
      </PageColumn>
    </FieldTone.Provider>
  )
}
