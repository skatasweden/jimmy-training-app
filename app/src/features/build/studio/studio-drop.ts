import { pointerWithin, closestCenter, type CollisionDetection, type UniqueIdentifier } from '@dnd-kit/core'
import { getEventCoordinates } from '@dnd-kit/utilities'
import type { Exercise } from '@/hooks/useExercises'

/**
 * Dragging an exercise from the studio's library into the rows (spec 2026-12-18, Track D) — the
 * pure part. A library item's drag id is `lib:<exercise id>`; the rows are SortableRows' own
 * droppables (their draft keys); under the list sits one more droppable, the end zone.
 */

export const LIBRARY_DRAG_PREFIX = 'lib:'
/** The droppable under the rows (and around the empty card): dropping there adds at the end. */
export const ROWS_END_ID = 'studio-rows-end'

/** What a library item carries while it is dragged (the overlay draws it, the drop inserts it). */
export interface LibraryDragData {
  kind: 'library'
  exercise: Exercise
  name: string
  image: string | null
}

export const libraryDragId = (exerciseId: string) => `${LIBRARY_DRAG_PREFIX}${exerciseId}`
export const isLibraryDrag = (id: UniqueIdentifier) => String(id).startsWith(LIBRARY_DRAG_PREFIX)

export function libraryDragData(data: unknown): LibraryDragData | null {
  const d = data as Partial<LibraryDragData> | null | undefined
  return d && d.kind === 'library' && d.exercise ? (d as LibraryDragData) : null
}

/**
 * Rows keep dnd-kit's `closestCenter` among the rows (the reorder feels as before — the end zone is
 * not a row). A library item only lands where the pointer is — over a row or the end zone; over the
 * library itself it lands nowhere.
 */
export const studioCollision: CollisionDetection = (args) =>
  isLibraryDrag(args.active.id)
    ? pointerWithin(args)
    : closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => c.id !== ROWS_END_ID) })

/** The part of a dnd-kit drag event the drop needs (DragMoveEvent / DragOverEvent / DragEndEvent fit). */
export interface StudioDragEvent {
  active: {
    id: UniqueIdentifier
    data: { current?: unknown }
    rect: { current: { translated: { top: number; height: number } | null } }
  }
  over: { id: UniqueIdentifier; rect: { top: number; height: number } } | null
  activatorEvent: Event | null
  delta: { x: number; y: number }
}

export type StudioDrop = { kind: 'insert'; index: number; exercise: Exercise }

/**
 * Where a library item would land: over a row → before it when the pointer is in the row's upper
 * half, after it in the lower half; over the end zone → last. Anything else (a row dragged, a drop
 * outside the rows) → null — reordering stays SortableRows' own.
 */
export function resolveStudioDrop(e: StudioDragEvent, keys: readonly string[]): StudioDrop | null {
  if (!isLibraryDrag(e.active.id) || !e.over) return null
  const data = libraryDragData(e.active.data.current)
  if (!data) return null
  const overId = String(e.over.id)
  if (overId === ROWS_END_ID) return { kind: 'insert', index: keys.length, exercise: data.exercise }
  const at = keys.indexOf(overId)
  if (at < 0) return null
  const y = pointerY(e)
  const middle = e.over.rect.top + e.over.rect.height / 2
  return { kind: 'insert', index: y !== null && y > middle ? at + 1 : at, exercise: data.exercise }
}

/** Where the pointer is now (the same point dnd-kit's collision uses), else the dragged card's centre. */
function pointerY(e: StudioDragEvent): number | null {
  const start = e.activatorEvent ? getEventCoordinates(e.activatorEvent) : null
  if (start) return start.y + e.delta.y
  const r = e.active.rect.current.translated
  return r ? r.top + r.height / 2 : null
}

/** Put `item` at `index` (0 = first, length = last). */
export function insertAt<T>(list: readonly T[], index: number, item: T): T[] {
  const i = Math.max(0, Math.min(index, list.length))
  return [...list.slice(0, i), item, ...list.slice(i)]
}
