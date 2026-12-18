import { describe, it, expect } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { DndContext } from '@dnd-kit/core'
import { reorderOnDrop, SortableRows, useSortableSensors } from './SortableRows'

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

describe('SortableRows external (the studio shares one DndContext, 2026-12-18 Track D)', () => {
  function External({ initial, onReorder }: { initial: string[]; onReorder: (next: string[]) => void }) {
    const sensors = useSortableSensors()
    return (
      <DndContext sensors={sensors}>
        <SortableRows
          external
          ids={initial}
          onReorder={onReorder}
          labels={labels}
          testId="rows"
          renderItem={(id) => <span>{`Rad ${id}`}</span>}
        />
      </DndContext>
    )
  }

  it('renders the same rows inside the parent context (no context of its own) and ↑/↓ still reorder', () => {
    const seen: string[][] = []
    render(<External initial={['a', 'b', 'c']} onReorder={(n) => seen.push(n)} />)
    const rows = within(screen.getByTestId('rows')).getAllByRole('listitem')
    expect(rows.map((r) => r.textContent)).toEqual(['⋮⋮Rad a↑↓', '⋮⋮Rad b↑↓', '⋮⋮Rad c↑↓'])
    fireEvent.click(within(rows[1]).getByRole('button', { name: labels.moveUp }))
    expect(seen).toEqual([['b', 'a', 'c']])
  })

  it('the pure drop handler: a row over another row moves it; anything else is not ours', () => {
    const ids = ['a', 'b', 'c']
    expect(reorderOnDrop(ids, 'a', 'c')).toEqual(['b', 'c', 'a'])
    expect(reorderOnDrop(ids, 'c', 'a')).toEqual(['c', 'a', 'b'])
    expect(reorderOnDrop(ids, 'b', 'b')).toBeNull()
    expect(reorderOnDrop(ids, 'b', null)).toBeNull()
    expect(reorderOnDrop(ids, 'lib:e1', 'b')).toBeNull() // a library item is the studio's, not a reorder
    expect(reorderOnDrop(ids, 'a', 'studio-rows-end')).toBeNull()
  })
})
