import type { ReactNode } from 'react'
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, TouchSensor, useDndMonitor, useSensor, useSensors, type DragEndEvent, type UniqueIdentifier } from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

/**
 * THE drag-to-reorder primitive (DESIGN_SYSTEM.md): hairline rows with a ⋮⋮ handle that works
 * with a thumb (TouchSensor), a mouse (PointerSensor) and the keyboard (KeyboardSensor via the
 * handle); the ↑/↓ buttons stay as the explicit keyboard/test path. The parent owns the order —
 * onReorder(next) fires on drop and on ↑/↓. Never a second DnD implementation anywhere.
 *
 * `external` (the desktop studio, 2026-12-18 Track D): the list joins a `DndContext` its parent
 * owns — built with THE same sensors (`useSortableSensors`) — so the studio's library items can be
 * dragged into the same space as the rows. The list still reorders itself on drop (it listens to
 * the parent's context); the parent only handles drops that are not a row over a row.
 */
export interface SortableRowsLabels {
  drag: string
  moveUp: string
  moveDown: string
}

/** THE sensors of every drag in the app: a mouse after 4px, a thumb after 150 ms, the keyboard via the handle. */
export function useSortableSensors() {
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
}

/** The drop of one row over another: the next order, or null when it changes nothing or is not a row of `ids`. */
export function reorderOnDrop(ids: string[], activeId: UniqueIdentifier, overId: UniqueIdentifier | null | undefined): string[] | null {
  if (overId == null || activeId === overId) return null
  const from = ids.indexOf(String(activeId))
  const to = ids.indexOf(String(overId))
  if (from < 0 || to < 0) return null
  return arrayMove(ids, from, to)
}

export function SortableRows({
  ids,
  onReorder,
  renderItem,
  labels,
  testId,
  rowTestId,
  tone = 'line',
  external = false,
}: {
  /** Join the parent's `DndContext` (same sensors) instead of owning one. Default: its own. */
  external?: boolean
  /** `soft` (the builders on the phone, 2026-12-17): the rows inside one white card, no ↑/↓ — the row's own sheet moves it; the handle drags. */
  tone?: 'line' | 'soft'
  ids: string[]
  onReorder: (next: string[]) => void
  renderItem: (id: string, index: number) => ReactNode
  labels: SortableRowsLabels
  testId?: string
  rowTestId?: (index: number) => string
}) {
  const sensors = useSortableSensors()
  function onDragEnd(e: DragEndEvent) {
    const next = reorderOnDrop(ids, e.active.id, e.over?.id)
    if (next) onReorder(next)
  }
  function move(index: number, dir: -1 | 1) {
    const to = index + dir
    if (to < 0 || to >= ids.length) return
    onReorder(arrayMove(ids, index, to))
  }
  const list = (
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
  )
  if (external) {
    return (
      <>
        <DropListener onDragEnd={onDragEnd} />
        {list}
      </>
    )
  }
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      {list}
    </DndContext>
  )
}

/** Listens to the parent's context (only rendered in `external` mode — the hook needs a context). */
function DropListener({ onDragEnd }: { onDragEnd: (e: DragEndEvent) => void }) {
  useDndMonitor({ onDragEnd })
  return null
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
