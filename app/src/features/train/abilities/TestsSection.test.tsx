import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import i18n from '../../../locales'
import type { CatalogEntry, TestResult } from '@/hooks/useAbilityTests'
import { localDay } from '@/lib/day'

const record = vi.fn()
const remove = vi.fn()
const restore = vi.fn()
const catalog: { data: CatalogEntry[] } = { data: [] }
const results: { data: TestResult[] } = { data: [] }
vi.mock('@/hooks/useAbilityTests', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useAbilityTests')>()),
  useAbilityCatalog: () => ({ ...catalog, isLoading: false, isError: false, error: null }),
  useAbilityTests: () => ({ ...results, isLoading: false }),
  useRecordTest: () => ({ mutateAsync: record, isPending: false }),
  useRemoveTest: () => ({ mutateAsync: remove, isPending: false }),
  useRestoreTest: () => ({ mutateAsync: restore, isPending: false }),
}))

import { TestsSection } from './TestsSection'

const entry = (over: Partial<CatalogEntry>): CatalogEntry => ({
  key: 'x', category: 'explosiveness', kind: 'guide', storage: 'test', unit: 'cm', better: 'higher', sided: false, per_exercise: false,
  is_standard: true, min: 0, max: 100, decimals: 0, retest_weeks: 10, video_url: null, own: false, current: null,
  texts: { sv: { name: 'X', instructions: 'Gör så här.' }, en: { name: 'X en', instructions: 'Do this.' } }, ...over,
})

describe('TestsSection — "Tester" on Förmåga', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    record.mockReset().mockResolvedValue({ results: [], entry: null })
    remove.mockReset().mockResolvedValue({})
    restore.mockReset().mockResolvedValue({})
    catalog.data = [
      entry({ key: 'vertical_jump_cm', texts: { sv: { name: 'Hopp rakt upp', instructions: 'Stå bredvid en vägg.' } }, current: { value: 42, left: null, right: null, measured_on: '2026-09-01', retest_due_on: '2026-11-10' } }),
      entry({ key: 'standing_long_jump_cm', max: 400, texts: { sv: { name: 'Stående längdhopp', instructions: '' } } }),
      entry({ key: 'knee_to_wall_cm', category: 'mobility', sided: true, decimals: 1, max: 25, texts: { sv: { name: 'Knä mot vägg', instructions: 'Böj knät mot väggen.' } }, current: { value: null, left: 9, right: 10.5, measured_on: localDay(), retest_due_on: '2099-01-01' } }),
      entry({ key: 'max_hr_bpm', is_standard: false, storage: 'ability', texts: { sv: { name: 'Maxpuls', instructions: '' } } }),
      // a sport's own test (climbing): listed once it has a result, so it can be seen and changed
      entry({ key: 'max_hang_s', category: 'balance', is_standard: false, texts: { sv: { name: 'Häng på list', instructions: '' } }, current: { value: 30, left: null, right: null, measured_on: '2026-12-17', retest_due_on: '2099-01-01' } }),
      entry({ key: 'campus_reach_cm', category: 'balance', is_standard: false, texts: { sv: { name: 'Campus-räckvidd', instructions: '' } } }),
    ]
    results.data = [{ id: 'r1', ability_key: 'knee_to_wall_cm', side: 'left', value: 8, tested_on: '2026-09-01', note: null, created_at: '2026-09-01T10:00:00Z' }]
  })

  it('lists the standard tests by category: value or "Inte testat" (never 0), L/R, "Testa igen" when due, the ~30 min line', () => {
    render(<TestsSection orgId="o1" />)
    expect(screen.getByText(/ungefär 30 minuter/)).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Explosivitet' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Rörlighet' })).toBeTruthy()
    const rows = screen.getAllByTestId('test-row')
    // the max heart rate is no test; a sport's test shows once it has a result, not before
    expect(rows).toHaveLength(4)
    expect(screen.getByText('Häng på list')).toBeTruthy()
    expect(screen.queryByText('Campus-räckvidd')).toBeNull()
    expect(within(rows[0]!).getByText('42 cm')).toBeTruthy()
    expect(within(rows[0]!).getByTestId('retest-due').textContent).toMatch(/^Testa igen /)
    expect(within(rows[1]!).getByText('Inte testat')).toBeTruthy()
    expect(within(rows[2]!).getByText('V 9 · H 10,5 cm')).toBeTruthy()
    expect(within(rows[2]!).queryByTestId('retest-due')).toBeNull()
  })

  it('a sided test: the sheet shows how to do it, saves left and right with today, and lists earlier results with Ta bort → Ångra', async () => {
    render(<TestsSection orgId="o1" />)
    fireEvent.click(screen.getByRole('button', { name: /Knä mot vägg/ }))
    const sheet = within(screen.getByRole('dialog', { name: 'Knä mot vägg' }))
    expect(sheet.getByTestId('test-instructions').textContent).toBe('Böj knät mot väggen.')
    fireEvent.change(sheet.getByLabelText('Vänster (cm)'), { target: { value: '9,5' } })
    fireEvent.change(sheet.getByLabelText('Höger (cm)'), { target: { value: '11' } })
    fireEvent.click(sheet.getByRole('button', { name: 'Spara' }))
    await waitFor(() => expect(record).toHaveBeenCalledWith({ ability: 'knee_to_wall_cm', tested_on: localDay(), left: 9.5, right: 11 }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: /Knä mot vägg/ }))
    const again = within(screen.getByRole('dialog'))
    const history = within(again.getByTestId('test-history'))
    expect(history.getByText(/vänster/)).toBeTruthy()
    fireEvent.click(history.getByRole('button', { name: /Ta bort 8 cm/ }))
    await waitFor(() => expect(remove).toHaveBeenCalledWith('r1'))
    fireEvent.click(await history.findByRole('button', { name: 'Ångra' }))
    await waitFor(() => expect(restore).toHaveBeenCalledWith('r1'))
  })

  it('a value outside the range is not sent; one side alone is fine', async () => {
    render(<TestsSection orgId="o1" />)
    fireEvent.click(screen.getByRole('button', { name: /Knä mot vägg/ }))
    const sheet = within(screen.getByRole('dialog'))
    fireEvent.change(sheet.getByLabelText('Vänster (cm)'), { target: { value: '90' } })
    fireEvent.click(sheet.getByRole('button', { name: 'Spara' }))
    expect(sheet.getByRole('alert').textContent).toMatch(/mellan 0 och 25 cm/)
    expect(record).not.toHaveBeenCalled()
    fireEvent.change(sheet.getByLabelText('Vänster (cm)'), { target: { value: '' } })
    fireEvent.change(sheet.getByLabelText('Höger (cm)'), { target: { value: '12' } })
    fireEvent.click(sheet.getByRole('button', { name: 'Spara' }))
    await waitFor(() => expect(record).toHaveBeenCalledWith({ ability: 'knee_to_wall_cm', tested_on: localDay(), right: 12 }))
  })

  it('a one-value test sends value; the text follows the language, else Swedish', async () => {
    await i18n.changeLanguage('fi')
    render(<TestsSection orgId="o1" />)
    expect(screen.getByRole('heading', { name: 'Testit' })).toBeTruthy()
    expect(screen.getAllByText('Ei testattu')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: /Stående längdhopp/ }))
    const sheet = within(screen.getByRole('dialog'))
    fireEvent.change(sheet.getByLabelText('Tulos (cm)'), { target: { value: '231' } })
    fireEvent.click(sheet.getByRole('button', { name: 'Tallenna' }))
    await waitFor(() => expect(record).toHaveBeenCalledWith({ ability: 'standing_long_jump_cm', tested_on: localDay(), value: 231 }))
  })
})
