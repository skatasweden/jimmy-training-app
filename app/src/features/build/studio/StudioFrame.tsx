import { useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useStudioChrome } from '@/components/shell/chrome'
import { useStudio, type PaneSide } from './StudioContext'
import { StudioDnd } from './StudioDnd'

/**
 * THE desktop studio frame (spec 2026-12-18 §4): only ≥ lg. A slim top bar, then three panes that
 * scroll on their own — the outline (left), the middle, the library (right) — divided by hairlines.
 * A folded side pane is a 52px rail with one 44px round icon button. Below 1280px only one side
 * pane is open at a time (the scope's `panes`). While mounted the app sidebar folds away
 * (`useStudioChrome`), so the document itself never scrolls. The three panes share ONE `DndContext`
 * (`StudioDnd`): the rows reorder in it and library items are dragged from the right into the rows.
 */

/** Every own scroller of the studio (the phone-frame rule: each one says what happens sideways). */
export const PANE_SCROLL = 'min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain'
const LEFT_W = 'w-[240px] xl:w-[256px] min-[1440px]:w-[280px]'
const RIGHT_W = 'w-[340px] xl:w-[360px] min-[1440px]:w-[400px]'
const RAIL = 'flex w-[52px] shrink-0 flex-col items-center gap-2 py-3'
/** A 44px round quiet icon button — the rails' and the panes' fold buttons. */
export const RAIL_BUTTON = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors duration-200 hover:bg-paper-2 hover:text-ink active:bg-paper-3'

export const PANE_ID: Record<PaneSide, string> = { left: 'studio-outline', right: 'studio-library' }

export function StudioFrame({ top, left, middle, right, leftRailExtra, forceRightOpen = false }: {
  top: ReactNode
  /** The left pane's content: its own header (shrink-0) and a `PANE_SCROLL` body. */
  left: ReactNode
  /** The middle's content; the frame gives it the scroller and the 860px column. */
  middle: ReactNode
  right: ReactNode
  /** Under the left rail's button when the outline is folded (the warnings badge). */
  leftRailExtra?: ReactNode
  /** An empty workout: the library opens (not stored as the person's choice). */
  forceRightOpen?: boolean
}) {
  useStudioChrome(true)
  const { panes } = useStudio()
  const { reveal } = panes
  useEffect(() => {
    if (forceRightOpen) reveal('right')
  }, [forceRightOpen, reveal])

  return (
    <StudioDnd>
      <div className="flex h-[100dvh] flex-col bg-paper" data-testid="studio">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line-soft bg-paper px-4">{top}</header>
        <div className="flex min-h-0 flex-1">
          {panes.left ? (
            <aside id={PANE_ID.left} className={`${LEFT_W} flex min-h-0 shrink-0 flex-col border-r border-line-soft`} data-testid="studio-left">{left}</aside>
          ) : (
            <div className={`${RAIL} border-r border-line-soft`} data-testid="studio-left-rail">
              <PaneToggle side="left" />
              {leftRailExtra}
            </div>
          )}
          <div className={`${PANE_SCROLL} min-w-0`} id="studio-middle" data-testid="studio-middle">
            <div className="mx-auto w-full max-w-[860px] px-6 pb-24 pt-6">{middle}</div>
          </div>
          {panes.right ? (
            <aside id={PANE_ID.right} className={`${RIGHT_W} flex min-h-0 shrink-0 flex-col border-l border-line-soft`} data-testid="studio-right">{right}</aside>
          ) : (
            <div className={`${RAIL} border-l border-line-soft`} data-testid="studio-right-rail">
              <PaneToggle side="right" />
            </div>
          )}
        </div>
      </div>
    </StudioDnd>
  )
}

/** The button that opens a folded pane (on its rail) or folds an open one (in the pane's header). */
export function PaneToggle({ side }: { side: PaneSide }) {
  const { t } = useTranslation('build')
  const { panes } = useStudio()
  const open = panes[side]
  const label = side === 'left'
    ? t(open ? 'studio.panes.hideOutline' : 'studio.panes.showOutline')
    : t(open ? 'studio.panes.hideLibrary' : 'studio.panes.showLibrary')
  return (
    <button type="button" onClick={() => panes.toggle(side)} aria-expanded={open} aria-controls={PANE_ID[side]} aria-label={label} title={label} className={RAIL_BUTTON} data-testid={`pane-toggle-${side}`}>
      {side === 'left' ? <OutlineIcon /> : <LibraryIcon />}
    </button>
  )
}

/** The outline: a list with a marker per line. */
function OutlineIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" aria-hidden="true">
      <path d="M9 6.5h11M9 12h11M9 17.5h11" /><circle cx="4.5" cy="6.5" r="1.1" fill="currentColor" stroke="none" /><circle cx="4.5" cy="12" r="1.1" fill="currentColor" stroke="none" /><circle cx="4.5" cy="17.5" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  )
}

/** The library: the product's dumbbell (DESIGN_SYSTEM "Icons" — from the gym). */
function LibraryIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 12h10" /><rect x="3.5" y="8" width="3.5" height="8" rx="1" /><rect x="17" y="8" width="3.5" height="8" rx="1" /><path d="M2 10.5v3M22 10.5v3" />
    </svg>
  )
}
