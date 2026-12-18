import { createContext, useContext, useState, type ReactNode } from 'react'
import { DndContext, DragOverlay, type DragStartEvent } from '@dnd-kit/core'
import { useSortableSensors } from '@/components/ui/SortableRows'
import { breakAfterSlash } from '@/lib/text'
import { libraryDragData, studioCollision, type LibraryDragData } from './studio-drop'

const InStudioDnd = createContext(false)

/** True inside the studio's one `DndContext`: the rows join it (`SortableRows external`), library items become draggable. */
export function useInStudioDnd(): boolean {
  return useContext(InStudioDnd)
}

/**
 * The studio's ONE `DndContext` around its three panes (spec 2026-12-18, Track D): THE sensors of
 * `SortableRows`, so the rows reorder exactly as before, and a library item can be dragged into a
 * position in the rows. dnd-kit only — never native HTML5 drag (DESIGN_SYSTEM "Sortable rows").
 * While a library item is dragged it floats as a paper card with the dock's shadow; the drop
 * itself is handled by the rows pane (it knows the rows), so this frame stays content-free.
 */
export function StudioDnd({ children }: { children: ReactNode }) {
  const sensors = useSortableSensors()
  const [dragging, setDragging] = useState<LibraryDragData | null>(null)
  const start = (e: DragStartEvent) => setDragging(libraryDragData(e.active.data.current))
  const stop = () => setDragging(null)
  return (
    <InStudioDnd.Provider value={true}>
      <DndContext sensors={sensors} collisionDetection={studioCollision} onDragStart={start} onDragEnd={stop} onDragCancel={stop}>
        {children}
        {/* no drop animation: a dropped card has become a row, it does not fly back */}
        <DragOverlay dropAnimation={null}>{dragging ? <DragCard item={dragging} /> : null}</DragOverlay>
      </DndContext>
    </InStudioDnd.Provider>
  )
}

/** The exercise in the hand: its picture and its name on paper. */
function DragCard({ item }: { item: LibraryDragData }) {
  return (
    <div className="flex h-full min-h-[64px] w-full max-w-[320px] cursor-grabbing items-center gap-3 rounded-card bg-paper px-3 py-2 shadow-dock" data-testid="library-drag-card">
      <span className="relative flex h-[48px] w-[38px] shrink-0 items-center justify-center overflow-hidden rounded-control bg-paper-2" aria-hidden="true">
        {item.image ? <img src={item.image} alt="" className="h-full w-full object-cover" /> : <span className="font-display text-[1.1rem] leading-none text-faint">{(item.name.trim()[0] ?? '·').toUpperCase()}</span>}
      </span>
      <span className="min-w-0 flex-1 font-display text-[1rem] leading-[1.2] text-ink [overflow-wrap:anywhere]">{breakAfterSlash(item.name)}</span>
    </div>
  )
}
