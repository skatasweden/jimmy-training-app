import type { ReactNode } from 'react'
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, TouchSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

/**
 * THE drag-to-reorder primitive (DESIGN_SYSTEM.md): hairline rows with a ⋮⋮ handle that works
 * with a thumb (TouchSensor), a mouse (PointerSensor) and the keyboard (KeyboardSensor via the
 * handle); the ↑/↓ buttons stay as the explicit keyboard/test path. The parent owns the order —
 * onReorder(next, moved) fires on drop and on ↑/↓, `moved` = the row that was moved. Never a second DnD implementation anywhere.
 */
export interface SortableRowsLabels {
  drag: string
  moveUp: string
  moveDown: string
}

export function SortableRows({
  ids,
  onReorder,
  renderItem,
  labels,
  testId,
  rowTestId,
  tone = 'line',
}: {
  /** `soft` (the builders on the phone, 2026-12-17): the rows inside one white card, no ↑/↓ — the row's own sheet moves it; the handle drags. */
  tone?: 'line' | 'soft'
  ids: string[]
  onReorder: (next: string[], moved: string) => void
  renderItem: (id: string, index: number) => ReactNode
  labels: SortableRowsLabels
  testId?: string
  rowTestId?: (index: number) => string
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  function onDragEnd(e: DragEndEvent) {
    const { active, over } = e
    if (!over || active.id === over.id) return
    const from = ids.indexOf(String(active.id))
    const to = ids.indexOf(String(over.id))
    if (from < 0 || to < 0) return
    onReorder(arrayMove(ids, from, to), ids[from])
  }
  function move(index: number, dir: -1 | 1) {
    const to = index + dir
    if (to < 0 || to >= ids.length) return
    onReorder(arrayMove(ids, index, to), ids[index])
  }
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ol className={tone === 'soft' ? 'm-0 list-none rounded-card bg-surface p-0 shadow-card divide-y divide-line-soft' : 'border-t border-line list-none p-0 m-0'} data-testid={testId}>
          {ids.map((id, i) => (
            <SortableRow
              key={id}
              id={id}
              index={i}
              count={ids.length}
              labels={labels}
              onMove={(dir) => move(i, dir)}
              testId={rowTestId?.(i)}
              soft={tone === 'soft'}
            >
              {renderItem(id, i)}
            </SortableRow>
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  )
}

function SortableRow({
  id,
  index,
  count,
  labels,
  onMove,
  testId,
  soft,
  children,
}: {
  soft: boolean
  id: string
  index: number
  count: number
  labels: SortableRowsLabels
  onMove: (dir: -1 | 1) => void
  testId?: string
  children: ReactNode
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  return (
    <li
      ref={setNodeRef}
      data-testid={testId}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`${soft ? `relative pl-1 pr-3 first:rounded-t-card last:rounded-b-card ${isDragging ? 'z-10 bg-surface shadow-dock' : ''}` : `border-b border-line py-3 ${isDragging ? 'opacity-60' : ''}`} flex items-center gap-1`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={labels.drag}
        className="min-h-[48px] min-w-[36px] shrink-0 cursor-grab active:cursor-grabbing select-none font-mono text-[1rem] leading-none text-faint hover:text-ink [touch-action:none]"
      >
        ⋮⋮
      </button>
      <div className="min-w-0 flex-1">{children}</div>
      {soft ? null : <div className="flex shrink-0 items-center gap-2">
        <button type="button" onClick={() => onMove(-1)} disabled={index === 0} aria-label={labels.moveUp} className="min-h-[44px] min-w-[44px] rounded border border-line text-ink hover:border-ink disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer [touch-action:manipulation]">↑</button>
        <button type="button" onClick={() => onMove(1)} disabled={index === count - 1} aria-label={labels.moveDown} className="min-h-[44px] min-w-[44px] rounded border border-line text-ink hover:border-ink disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer [touch-action:manipulation]">↓</button>
      </div>}
    </li>
  )
}
