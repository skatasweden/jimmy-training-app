import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type KeyboardEvent, type ReactNode, type SetStateAction } from 'react'
import { useDndMonitor, useDroppable } from '@dnd-kit/core'
import { useTranslation } from 'react-i18next'
import { useExerciseImages, type Exercise } from '@/hooks/useExercises'
import { useExerciseName } from '@/hooks/useExerciseName'
import { WORKOUT_LIMITS, type Workout } from '@/hooks/useWorkouts'
import type { CoachStep } from '@/hooks/useSessions'
import { useActiveOrg } from '@/lib/org-context'
import { supersetLabels, tempKey, type RowDraft } from '@/lib/prescription'
import { groupAsSuperset, insertAfter, isContiguous, moveBlock, removeKeys, starterDraft, swapExercise, ungroup } from '@/lib/workout-rows'
import type { FromState } from '@/components/ui/BackLink'
import { SortableRows } from '@/components/ui/SortableRows'
import { SoftCard } from '@/components/soft/SoftCard'
import { FACT } from '@/components/soft/soft'
import type { WorkoutEditor } from '../workouts/useWorkoutEditor'
import { H2 } from '../ui'
import { useOptionalStudio, useRegisterEditor, type ActiveEditor } from './StudioContext'
import { StudioRow, type FocusField } from './StudioRow'
import { useInStudioDnd } from './StudioDnd'
import { insertAt, isLibraryDrag, resolveStudioDrop, ROWS_END_ID, type StudioDragEvent } from './studio-drop'

/** Which rows are selected, which one shows Mer, and a pending request to bring a row into view. */
export interface RowSelection {
  /** Selected draft keys (any order; read through `ordered`). */
  keys: string[]
  /** Where a Shift-range starts. */
  anchor: string | null
  /** The one row showing Mer. */
  expanded: string | null
  /** Scroll this row into view (and focus `field` once open, or its name); `seq` makes a repeat count. */
  reveal: { key: string; field: FocusField | null; name?: boolean; seq: number } | null
}
export const NO_SELECTION: RowSelection = { keys: [], anchor: null, expanded: null, reveal: null }

let revealSeq = 0
/** Select one row (the outline, a warning, an insert): optionally open it and focus one of its fields. */
export function selectOnly(key: string, opts: { expand?: boolean; field?: FocusField | null; name?: boolean } = {}): RowSelection {
  return { keys: [key], anchor: key, expanded: opts.expand ? key : null, reveal: { key, field: opts.field ?? null, name: opts.name, seq: ++revealSeq } }
}

export function useRowSelection() {
  return useState<RowSelection>(NO_SELECTION)
}

const UNDO_MS = 6000
const TOOL = 'inline-flex min-h-[40px] items-center rounded-full bg-paper-2 px-4 text-[0.9rem] font-medium text-ink transition-colors duration-150 hover:bg-paper-3 disabled:cursor-not-allowed disabled:opacity-40'
const norm = (g: string) => g.trim().toUpperCase()

/**
 * The middle of the studio (spec 2026-12-18 §6.2 + §6.4): the workout's rows as ONE soft card of
 * `StudioRow`s (THE `SortableRows`, so the handle still drags), a sticky toolbar for what is
 * selected, and the keyboard. It registers itself as the scope's active editor, so "+" in the
 * library adds after the selection. Every change goes through the editor hook: typing via
 * `onDrafts(next)` (debounced), everything structural via `onDrafts(next, { structural: true })`.
 * Inside the studio's `DndContext` (Track D) a library item dropped on the rows lands where the
 * accent line shows — one structural change, the new row selected — exactly like "+".
 */
export function RowsPane({ editor, workout, selection, exerciseHref, linkState }: {
  editor: WorkoutEditor
  workout: Workout
  /** Owned by the studio when the outline also selects rows; the pane's own otherwise. */
  selection?: [RowSelection, Dispatch<SetStateAction<RowSelection>>]
  exerciseHref: (exerciseId: string) => string
  linkState: { from: FromState }
}) {
  const { t } = useTranslation(['build', 'workouts', 'common'])
  const { orgId } = useActiveOrg()
  const exName = useExerciseName()
  const images = useExerciseImages(orgId)
  const studio = useOptionalStudio()
  const own = useRowSelection()
  const [sel, setSel] = selection ?? own
  const [menuKey, setMenuKey] = useState<string | null>(null)
  const [undo, setUndo] = useState<{ run: (current: RowDraft[]) => RowDraft[] } | null>(null)
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const paneRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef(editor)
  editorRef.current = editor
  const inDnd = useInStudioDnd()
  const [libDrag, setLibDrag] = useState<LibraryDrag>(null)
  const onLibDrag = useCallback((next: LibraryDrag) => setLibDrag((cur) => (!!cur === !!next && cur?.index === next?.index ? cur : next)), [])

  const drafts = editor.drafts
  const keyOrder = useMemo(() => new Map(drafts.map((d, i) => [d.key, i])), [drafts])
  /** The selected keys that still exist, in list order. */
  const ordered = useMemo(() => sel.keys.filter((k) => keyOrder.has(k)).sort((a, b) => keyOrder.get(a)! - keyOrder.get(b)!), [sel.keys, keyOrder])
  const labels = supersetLabels(drafts.map((d) => d.superset_group))
  const nameOf = (d: RowDraft) => (d.exercise ? exName({ id: d.exercise_id, name: d.exercise.name }) : '—')

  const structural = (next: RowDraft[]) => editorRef.current.onDrafts(next, { structural: true })
  /** Room for one more row? The server takes at most WORKOUT_LIMITS.rowsMax. */
  const hasRoom = () => editorRef.current.drafts.length < WORKOUT_LIMITS.rowsMax
  const full = drafts.length >= WORKOUT_LIMITS.rowsMax ? t('build:rows.tooMany', { max: WORKOUT_LIMITS.rowsMax }) : null

  // ---- the library adds into this pane ----
  const anchorKey = ordered.length ? ordered[ordered.length - 1]! : null
  const anchorDraft = anchorKey ? drafts.find((d) => d.key === anchorKey) ?? null : null
  // The library re-renders when the active editor changes, so it depends on which exercises are in
  // the workout — never on the drafts themselves, which change on every keystroke.
  const exerciseKey = [...new Set(drafts.map((d) => d.exercise_id))].sort().join('\n')
  const active = useMemo<ActiveEditor>(() => {
    const add = (after: string | null, ex: Exercise) => {
      if (!hasRoom()) return
      const d = starterDraft(ex)
      structural(insertAfter(editorRef.current.drafts, after, [d]))
      setMenuKey(null)
      setSel(selectOnly(d.key))
    }
    return {
      insert: (ex) => add(anchorKey, ex),
      insertAfter: (rowKey, ex) => add(rowKey, ex),
      swap: (rowKey, ex) => structural(editorRef.current.drafts.map((d) => (d.key === rowKey ? swapExercise(d, ex) : d))),
      anchorName: anchorDraft ? nameOf(anchorDraft) : null,
      exerciseIds: new Set(exerciseKey ? exerciseKey.split('\n') : []),
      full,
      rowName: (rowKey) => {
        const d = editorRef.current.drafts.find((x) => x.key === rowKey)
        return d ? nameOf(d) : '—'
      },
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exerciseKey, full, anchorKey, anchorDraft?.exercise_id, exName])
  useRegisterEditor(active)

  // selecting another row (or removing it) leaves "similar to" / "swap" for the row it was about
  const mode = studio?.libraryMode
  useEffect(() => {
    if (!studio || !mode || mode.kind === 'browse') return
    const gone = !keyOrder.has(mode.rowKey)
    const elsewhere = ordered.length > 0 && !ordered.includes(mode.rowKey)
    if (gone || elsewhere) studio.setLibraryMode({ kind: 'browse' })
  }, [studio, mode, keyOrder, ordered])

  // a reveal request: into view, then the field it names (Mer renders it) or the row's name
  useEffect(() => {
    const r = sel.reveal
    if (!r) return
    const row = paneRef.current?.querySelector<HTMLElement>(`[data-row-key="${r.key}"]`)
    row?.scrollIntoView?.({ block: 'nearest' })
    if (r.name) row?.querySelector<HTMLElement>('[data-row-name]')?.focus()
  }, [sel.reveal])

  useEffect(() => () => { if (undoTimer.current) clearTimeout(undoTimer.current) }, [])

  // ---- actions ----
  function select(key: string, e: { shift: boolean; toggle: boolean }) {
    setMenuKey((m) => (m === key ? m : null))
    setSel((s) => {
      if (e.toggle) {
        const on = s.keys.includes(key)
        return { ...s, keys: on ? s.keys.filter((k) => k !== key) : [...s.keys, key], anchor: key, reveal: null }
      }
      if (e.shift && s.anchor && keyOrder.has(s.anchor)) {
        const [a, b] = [keyOrder.get(s.anchor)!, keyOrder.get(key)!].sort((x, y) => x - y)
        return { ...s, keys: drafts.slice(a, b + 1).map((d) => d.key), reveal: null }
      }
      return { ...s, keys: [key], anchor: key, expanded: s.expanded === key ? key : null, reveal: null }
    })
  }
  function removeWithUndo(keys: string[]) {
    if (keys.length === 0) return
    const { next, undo: back } = removeKeys(editorRef.current.drafts, keys)
    structural(next)
    setSel(NO_SELECTION)
    setMenuKey(null)
    setUndo({ run: back })
    if (undoTimer.current) clearTimeout(undoTimer.current)
    undoTimer.current = setTimeout(() => setUndo(null), UNDO_MS)
  }
  function onUndo() {
    if (!undo) return
    if (undoTimer.current) clearTimeout(undoTimer.current)
    structural(undo.run(editorRef.current.drafts))
    setUndo(null)
  }
  function move(keys: string[], dir: -1 | 1, focusKey: string) {
    const next = moveBlock(editorRef.current.drafts, keys, dir)
    if (next === editorRef.current.drafts) return
    structural(next)
    setSel((s) => ({ ...s, reveal: { key: focusKey, field: null, name: true, seq: ++revealSeq } }))
  }
  /** A library item dropped at `index` of the rows (Track D): a new row there, selected — like "+". */
  function dropAt(index: number, ex: Exercise) {
    if (!hasRoom()) return
    const d = starterDraft(ex)
    structural(insertAt(editorRef.current.drafts, index, d))
    setMenuKey(null)
    setSel(selectOnly(d.key))
  }
  function duplicate(d: RowDraft) {
    if (!hasRoom()) return
    const { id: _id, ...rest } = d
    const copy: RowDraft = { ...rest, key: tempKey() }
    structural(insertAfter(editorRef.current.drafts, d.key, [copy]))
    setMenuKey(null)
    setSel(selectOnly(copy.key))
  }
  function openLibrary(kind: 'swap' | 'similar', d: RowDraft) {
    if (!studio) return
    setSel(selectOnly(d.key))
    studio.setLibraryMode({ kind, rowKey: d.key, exerciseId: d.exercise_id })
    studio.panes.open('right')
  }

  function onRowKeyDown(e: KeyboardEvent<HTMLButtonElement>, d: RowDraft, i: number) {
    const block = ordered.includes(d.key) ? ordered : [d.key]
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.altKey) {
      e.preventDefault()
      move(block, e.key === 'ArrowUp' ? -1 : 1, d.key)
      return
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const to = drafts[i + (e.key === 'ArrowUp' ? -1 : 1)]
      if (!to) return
      if (e.shiftKey) {
        const anchor = sel.anchor && keyOrder.has(sel.anchor) ? sel.anchor : d.key
        const [a, b] = [keyOrder.get(anchor)!, i + (e.key === 'ArrowUp' ? -1 : 1)].sort((x, y) => x - y)
        setSel((s) => ({ ...s, keys: drafts.slice(a, b + 1).map((x) => x.key), anchor, reveal: { key: to.key, field: null, name: true, seq: ++revealSeq } }))
      } else setSel((s) => ({ ...selectOnly(to.key, { name: true }), expanded: s.expanded === to.key ? to.key : null }))
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      setSel((s) => ({ ...s, keys: s.keys.includes(d.key) ? s.keys : [d.key], anchor: s.keys.includes(d.key) ? s.anchor : d.key, expanded: s.expanded === d.key ? null : d.key, reveal: null }))
      return
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      removeWithUndo(block)
    }
  }
  function onPaneKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'Escape') return
    if (sel.expanded) {
      const key = sel.expanded
      setSel((s) => ({ ...s, expanded: null, reveal: { key, field: null, name: true, seq: ++revealSeq } }))
    } else if (menuKey) setMenuKey(null)
    else if (studio && studio.libraryMode.kind !== 'browse') studio.setLibraryMode({ kind: 'browse' })
    else if (sel.keys.length) setSel(NO_SELECTION)
    else return
    e.preventDefault()
  }

  // ---- what the rows show ----
  const groups = drafts.map((d) => norm(d.superset_group))
  const rounds = new Map<string, number>()
  drafts.forEach((d, i) => { const g = groups[i]!; if (g) rounds.set(g, Math.max(rounds.get(g) ?? 0, d.set_count)) })
  const saved = editor.status === 'saved'
  function stepFor(d: RowDraft): CoachStep | null {
    if (!saved || !d.id) return null
    const row = workout.rows.find((r) => r.id === d.id)
    if (!row) return null
    return workout.coach.steps.find((s) => s.position === row.position) ?? null
  }

  const canGroup = ordered.length >= 2 && isContiguous(drafts, ordered)
  const canUngroup = ordered.some((k) => !!groups[keyOrder.get(k)!])

  const emptyCard = (over: boolean) => (
    <SoftCard className={`mx-auto mt-10 max-w-[520px] text-center ${over ? 'ring-2 ring-accent' : ''}`} data-testid="rows-empty">
      <p className="text-[1rem] leading-[1.6] text-muted">{t('build:studio.empty.workout')}</p>
      {libDrag ? <p className="mt-2 text-[0.95rem] font-semibold text-accent">{t('build:studio.drag.dropHere')}</p> : null}
    </SoftCard>
  )

  return (
    <div ref={paneRef} onKeyDown={onPaneKeyDown} data-testid="rows-pane">
      {inDnd ? <LibraryDropMonitor keys={drafts.map((d) => d.key)} onDrag={onLibDrag} onDrop={dropAt} /> : null}
      <div className="sticky top-0 z-10 -mx-6 -mt-6 mb-4 flex min-h-[60px] flex-wrap items-center gap-2 border-b border-line-soft bg-paper px-6 py-2.5" data-testid="selection-toolbar">
        {undo ? (
          <p role="status" className="flex items-center gap-3 text-[0.95rem] text-ink" data-testid="undo-status">
            {t('build:studio.selection.removed')}
            <button type="button" onClick={onUndo} className={TOOL} data-testid="undo-remove">{t('build:studio.selection.undo')}</button>
          </p>
        ) : ordered.length > 0 ? (
          <>
            <span className="mr-2 text-[0.95rem] font-semibold tabular-nums text-ink" data-testid="selection-count">{t('build:studio.selection.count', { count: ordered.length })}</span>
            <button type="button" className={TOOL} disabled={!canGroup} title={canGroup ? undefined : t('build:studio.selection.needsRun')} onClick={() => structural(groupAsSuperset(drafts, ordered))}>{t('build:studio.selection.group')}</button>
            <button type="button" className={TOOL} disabled={!canUngroup} title={canUngroup ? undefined : t('build:studio.selection.notGrouped')} onClick={() => structural(ungroup(drafts, ordered))}>{t('build:studio.selection.ungroup')}</button>
            <button type="button" className={TOOL} onClick={() => removeWithUndo(ordered)}>{t('build:studio.selection.remove')}</button>
            <button type="button" className={`${TOOL} !bg-transparent hover:!bg-paper-2`} onClick={() => setSel(NO_SELECTION)}>{t('build:studio.selection.clear')}</button>
          </>
        ) : (
          <>
            <h2 className={`${H2} mr-1`}>{t('build:studio.outline.rows')}</h2>
            {drafts.length > 0 ? <span className={FACT}>{t('workouts:list.exercises', { count: drafts.length })}</span> : null}
          </>
        )}
      </div>

      {drafts.length === 0 ? (
        inDnd ? <RowsEndZone dragging={!!libDrag}>{emptyCard}</RowsEndZone> : emptyCard(false)
      ) : (
        <>
          <SortableRows
            external={inDnd}
            tone="soft"
            ids={drafts.map((d) => d.key)}
            onReorder={(keys) => structural(keys.map((k) => drafts.find((d) => d.key === k)!))}
            labels={{ drag: t('workouts:rows.drag'), moveUp: t('workouts:rows.moveUp'), moveDown: t('workouts:rows.moveDown') }}
            testId="studio-rows"
            rowTestId={(i) => `studio-li-${i}`}
            renderItem={(key, i) => {
              const d = drafts[i]?.key === key ? drafts[i]! : drafts.find((x) => x.key === key)
              if (!d) return null
              const g = groups[i]!
              const inRun = !!g && (groups[i - 1] === g || groups[i + 1] === g)
              const first = inRun && groups[i - 1] !== g
              const name = nameOf(d)
              const line = libDrag?.index === i ? 'top' : libDrag?.index === drafts.length && i === drafts.length - 1 ? 'bottom' : null
              return (
                <>
                  {line ? <span aria-hidden="true" className={`pointer-events-none absolute inset-x-2 z-20 h-0.5 rounded-full bg-accent ${line === 'top' ? '-top-px' : '-bottom-px'}`} data-testid="drop-line" /> : null}
                  <StudioRow
                    draft={d}
                    index={i}
                    count={drafts.length}
                    name={name}
                    image={images.data?.[d.exercise_id]}
                    label={labels[i] ?? null}
                    inRun={inRun}
                    caption={first ? t('build:studio.row.superset', { group: g, count: rounds.get(g) ?? 1 }) : null}
                    selected={ordered.includes(d.key)}
                    expanded={sel.expanded === d.key}
                    menuOpen={menuKey === d.key}
                    full={full}
                    error={editor.rowErrors[d.key] ?? null}
                    step={stepFor(d)}
                    exerciseHref={d.exercise && !d.exercise.deleted ? exerciseHref(d.exercise_id) : null}
                    linkState={linkState}
                    focus={sel.reveal && sel.reveal.key === d.key ? { field: sel.reveal.field, seq: sel.reveal.seq } : null}
                    onChange={(nd) => editor.onDrafts(drafts.map((x) => (x.key === d.key ? nd : x)))}
                    onSelect={(e) => select(d.key, e)}
                    onFocusRow={() => { if (!ordered.includes(d.key)) setSel((s) => ({ ...s, keys: [d.key], anchor: d.key, expanded: s.expanded === d.key ? d.key : null, reveal: null })) }}
                    onKeyDown={(e) => onRowKeyDown(e, d, i)}
                    onExpand={(open, field) => setSel((s) => ({ ...s, keys: s.keys.includes(d.key) ? s.keys : [d.key], anchor: s.keys.includes(d.key) ? s.anchor : d.key, expanded: open ? d.key : null, reveal: open && field ? { key: d.key, field, seq: ++revealSeq } : s.reveal }))}
                    onMenu={(open) => setMenuKey(open ? d.key : null)}
                    onSwap={() => openLibrary('swap', d)}
                    onSimilar={() => openLibrary('similar', d)}
                    onRemove={() => removeWithUndo([d.key])}
                    onDuplicate={() => duplicate(d)}
                    onMove={(dir) => move([d.key], dir, d.key)}
                  />
                </>
              )
            }}
          />
          {inDnd ? <RowsEndZone dragging={!!libDrag} /> : null}
        </>
      )}
    </div>
  )
}

/** A library drag in progress: where it would land (null = not over the rows). null = no library drag. */
type LibraryDrag = { index: number | null } | null

/** Follows the studio's drags (only rendered inside its `DndContext`): where a library item would land, and its drop. */
function LibraryDropMonitor({ keys, onDrag, onDrop }: { keys: string[]; onDrag: (d: LibraryDrag) => void; onDrop: (index: number, ex: Exercise) => void }) {
  const follow = (e: StudioDragEvent) => {
    if (isLibraryDrag(e.active.id)) onDrag({ index: resolveStudioDrop(e, keys)?.index ?? null })
  }
  useDndMonitor({
    onDragStart: (e) => { if (isLibraryDrag(e.active.id)) onDrag({ index: null }) },
    onDragMove: follow,
    onDragOver: follow,
    onDragEnd: (e) => {
      if (!isLibraryDrag(e.active.id)) return
      onDrag(null)
      const drop = resolveStudioDrop(e, keys)
      if (drop) onDrop(drop.index, drop.exercise)
    },
    onDragCancel: () => onDrag(null),
  })
  return null
}

/**
 * Under the rows (or around the empty card): dropping here adds last. Only a drop target while a
 * library item is dragged — a row's reorder and its keyboard moves never see it.
 */
function RowsEndZone({ dragging, children }: { dragging: boolean; children?: (over: boolean) => ReactNode }) {
  const { t } = useTranslation('build')
  const { setNodeRef, isOver } = useDroppable({ id: ROWS_END_ID, disabled: !dragging })
  const over = dragging && isOver
  if (children) return <div ref={setNodeRef}>{children(over)}</div>
  return (
    <div
      ref={setNodeRef}
      aria-hidden="true"
      className={`mt-3 flex h-16 items-center justify-center rounded-card border-2 border-dashed text-[0.9rem] font-medium transition-colors duration-150 ${!dragging ? 'border-transparent' : over ? 'border-accent bg-accent-tint text-accent' : 'border-line text-muted'}`}
      data-testid="rows-end-zone"
    >
      {dragging ? t('studio.drag.dropHere') : null}
    </div>
  )
}
