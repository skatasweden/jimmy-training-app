import { Outlet } from 'react-router-dom'
import { PageColumn } from '@/components/shell/AppShell'
import { useChrome } from '@/components/shell/chrome'
import { FieldTone } from '@/components/ui/Field'

/**
 * Skapa (2026-12-17): the builders in the phone column — wider on a computer so the exercise
 * gallery gets its columns. While a studio is on screen (≥ lg, spec 2026-12-18) the column steps
 * aside: the studio fills the screen itself.
 */
export function BuildLayout() {
  const { studio } = useChrome()
  return (
    <FieldTone.Provider value="soft">
      <PageColumn column={studio ? 'studio' : 'build'}>
        <Outlet />
      </PageColumn>
    </FieldTone.Provider>
  )
}
