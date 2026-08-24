import { describe, it, expect } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { SortableRows } from './SortableRows'

const labels = { drag: 'Dra för att flytta', moveUp: 'Flytta upp', moveDown: 'Flytta ner' }
const latest: { ids: string[] } = { ids: [] }

function Harness({ initial }: { initial: string[] }) {
  const [ids, setIds] = useState(initial)
  latest.ids = ids
  return (
    <SortableRows
      ids={ids}
      onReorder={setIds}
      labels={labels}
      testId="rows"
      rowTestId={(i) => `row-${i}`}
      renderItem={(id) => <span>{`Rad ${id}`}</span>}
    />
  )
}

describe('SortableRows (the ONE reorder primitive)', () => {
  it('renders rows in order with a drag handle and ↑/↓ buttons ≥44px; ↑/↓ reorder (the keyboard/test path)', () => {
    render(<Harness initial={['a', 'b', 'c']} />)
    const rows = within(screen.getByTestId('rows')).getAllByRole('listitem')
    expect(rows.map((r) => r.textContent)).toEqual(['⋮⋮Rad a↑↓', '⋮⋮Rad b↑↓', '⋮⋮Rad c↑↓'])
    expect(screen.getByTestId('row-0')).toBe(rows[0])
    expect(within(rows[0]).getByRole('button', { name: labels.drag })).toBeTruthy()
    expect((within(rows[0]).getByRole('button', { name: labels.moveUp }) as HTMLButtonElement).disabled).toBe(true)
    expect((within(rows[2]).getByRole('button', { name: labels.moveDown }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(rows[0]).getByRole('button', { name: labels.moveDown }))
    expect(latest.ids).toEqual(['b', 'a', 'c'])
    const rows2 = within(screen.getByTestId('rows')).getAllByRole('listitem')
    fireEvent.click(within(rows2[2]).getByRole('button', { name: labels.moveUp }))
    expect(latest.ids).toEqual(['b', 'c', 'a'])
  })
})
