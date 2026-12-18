import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Exercise } from '@/hooks/useExercises'
import { useIsWide } from '@/lib/use-media-query'

/**
 * What the studio's panes share (spec 2026-12-18 §5): the editor the library adds into, the
 * library's mode, and which side panes are open. One `StudioScope` per studio; the workout studio
 * has one editor, the program studio (Track C) swaps it when the day changes.
 */

/** The rows editor that is on screen — what "+" in the library adds into. */
export interface ActiveEditor {
  /** Adds after the selection's last row, or at the end. */
  insert(ex: Exercise): void
  insertAfter(rowKey: string, ex: Exercise): void
  swap(rowKey: string, ex: Exercise): void
  /** "Knäböj" for "Läggs in efter Knäböj"; null = at the end. */
  anchorName: string | null
  /** "I passet": the exercises already in the workout. */
  exerciseIds: ReadonlySet<string>
  /** Why no row can be added (the workout is at WORKOUT_LIMITS.rowsMax); null = there is room. */
  full: string | null
  rowName(rowKey: string): string
}

export type LibraryMode = { kind: 'browse' } | { kind: 'similar' | 'swap'; rowKey: string; exerciseId: string }
export type PaneSide = 'left' | 'right'

export interface Panes {
  left: boolean
  right: boolean
  /** ≥ 1280px: both side panes fit; below, opening one folds the other. */
  wide: boolean
  toggle(side: PaneSide): void
  open(side: PaneSide): void
  /** Open without remembering it as the person's choice. */
  reveal(side: PaneSide): void
}

interface Studio {
  activeEditor: ActiveEditor | null
  setActiveEditor: (update: (cur: ActiveEditor | null) => ActiveEditor | null) => void
  libraryMode: LibraryMode
  setLibraryMode: (m: LibraryMode) => void
  panes: Panes
}

const StudioContext = createContext<Studio | null>(null)

export function useStudio(): Studio {
  const s = useContext(StudioContext)
  if (!s) throw new Error('useStudio outside StudioScope')
  return s
}

/** The studio's scope, when there is one (a rows pane can render outside a studio in a test). */
export function useOptionalStudio(): Studio | null {
  return useContext(StudioContext)
}

/** Registers `editor` as the active editor while mounted (and whenever it changes — memoize it). */
export function useRegisterEditor(editor: ActiveEditor | null) {
  const studio = useOptionalStudio()
  const set = studio?.setActiveEditor
  useLayoutEffect(() => {
    if (!set) return
    set(() => editor)
    return () => set((cur) => (cur === editor ? null : cur))
  }, [editor, set])
}

/** The per-device choice of open panes (spec §4.2). */
export const PANES_KEY = 'studio.panes'

interface PaneState { left: boolean; right: boolean; last: PaneSide }

function readStored(): { left: boolean; right: boolean } | null {
  try {
    const raw = window.localStorage.getItem(PANES_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as { left?: unknown; right?: unknown }
    return typeof v.left === 'boolean' && typeof v.right === 'boolean' ? { left: v.left, right: v.right } : null
  } catch {
    return null
  }
}
function store(s: { left: boolean; right: boolean }) {
  try { window.localStorage.setItem(PANES_KEY, JSON.stringify({ left: s.left, right: s.right })) } catch { /* private mode: the choice is not remembered */ }
}

/** Which panes are shown for a state: from 1280px what is open; below, only the one opened last. */
function shown(s: PaneState, wide: boolean): { left: boolean; right: boolean } {
  if (wide || !(s.left && s.right)) return { left: s.left, right: s.right }
  return { left: s.last === 'left', right: s.last === 'right' }
}

/**
 * Pane state: the stored choice, or the defaults (both open from 1280px; at lg the library). Below
 * 1280px at most one side is shown — opening one folds the other. `reveal` opens a side without
 * storing it as the choice (an empty workout forces the library open).
 */
function usePanes(): Panes {
  const wide = useIsWide()
  const [state, setState] = useState<PaneState>(() => {
    const stored = readStored()
    if (stored) return { ...stored, last: stored.right || !stored.left ? 'right' : 'left' }
    return { left: wide, right: true, last: 'right' }
  })
  // what the person opened and folded themselves — the one stored; the fold below 1280px that makes room is not theirs
  const choice = useRef<{ left: boolean; right: boolean }>({ left: state.left, right: state.right })
  const change = useCallback((side: PaneSide, open: (isShown: boolean) => boolean, persist: boolean) => {
    setState((s) => {
      const now = shown(s, wide)
      const want = open(now[side])
      if (want === now[side] && want === s[side]) return s
      const next: PaneState = { ...s, [side]: want, last: want ? side : s.last }
      if (want && !wide) next[side === 'left' ? 'right' : 'left'] = false
      if (persist) {
        choice.current = { ...choice.current, [side]: want }
        store(choice.current)
      }
      return next
    })
  }, [wide])
  const toggle = useCallback((side: PaneSide) => change(side, (isShown) => !isShown, true), [change])
  const open = useCallback((side: PaneSide) => change(side, () => true, true), [change])
  const reveal = useCallback((side: PaneSide) => change(side, () => true, false), [change])
  const { left, right } = shown(state, wide)
  return useMemo(() => ({ left, right, wide, toggle, open, reveal }), [left, right, wide, toggle, open, reveal])
}

export function StudioScope({ children }: { children: ReactNode }) {
  const [activeEditor, setActive] = useState<ActiveEditor | null>(null)
  const [libraryMode, setLibraryMode] = useState<LibraryMode>({ kind: 'browse' })
  const panes = usePanes()
  const setActiveEditor = useCallback((update: (cur: ActiveEditor | null) => ActiveEditor | null) => setActive(update), [])
  const value = useMemo<Studio>(() => ({ activeEditor, setActiveEditor, libraryMode, setLibraryMode, panes }), [activeEditor, setActiveEditor, libraryMode, panes])
  return <StudioContext.Provider value={value}>{children}</StudioContext.Provider>
}
