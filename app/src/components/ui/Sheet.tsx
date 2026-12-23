import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type TouchEvent } from 'react'

/**
 * THE bottom overlay (DESIGN_SYSTEM.md): ink scrim, a paper sheet with 24px top corners, a grab
 * line, its name and a round close button; dvh-capped, safe-area padded, dialog semantics, closes on
 * Escape/scrim, locks body scroll. This is the ONLY overlay primitive; everything else on the
 * athlete surface is an inline panel. `mobileOnly` keeps the AppShell menu < lg.
 *
 * Focus goes back to whatever opened the sheet (the Konto tab, a row's button) when it closes —
 * by Escape, the scrim, the X or a row that navigates. The grab line is real: dragging the top of
 * the sheet (grab line + title row) down by more than 80px closes it; a shorter drag snaps back.
 *
 * The on-screen keyboard: iOS Safari (and Android Chrome by default) lay the keyboard OVER the
 * page — a `bottom: 0` sheet keeps its last part (the finish sheet's green button) under it while
 * you type. `useKeyboardInset()` lifts the sheet to the top of the keyboard from the visual
 * viewport and caps its height to what is left, so the sheet scrolls above the keys instead.
 *
 * The Escape/body-lock effect below re-runs whenever `onClose` changes identity — consumers with
 * hot re-renders should memoize `onClose` (e.g. `useCallback`) to avoid needless re-subscribes.
 */
export function Sheet({
  label,
  closeLabel,
  onClose,
  children,
  id,
  mobileOnly = false,
}: {
  label: string
  closeLabel: string
  onClose: () => void
  children: ReactNode
  id?: string
  mobileOnly?: boolean
}) {
  const panel = useRef<HTMLDivElement>(null)
  const dragFrom = useRef<number | null>(null)
  const dragBy = useRef(0)

  const closeButton = useRef<HTMLButtonElement>(null)
  const inset = useKeyboardInset()
  const keyboard: CSSProperties | undefined = inset ? { bottom: inset.bottom, maxHeight: Math.round(inset.height * 0.88) } : undefined

  // Focus moves to the close button on open and back to the opener on close. Runs once: `onClose`
  // changing identity must not move the focus. (Done here rather than with `autoFocus`, which would
  // focus the button before this effect could see who opened the sheet.)
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeButton.current?.focus({ preventScroll: true })
    return () => { if (opener?.isConnected) opener.focus({ preventScroll: true }) }
  }, [])

  const onDragStart = (e: TouchEvent) => { dragFrom.current = e.touches[0]?.clientY ?? null; dragBy.current = 0 }
  const onDragMove = (e: TouchEvent) => {
    if (dragFrom.current === null || !panel.current) return
    dragBy.current = Math.max(0, (e.touches[0]?.clientY ?? dragFrom.current) - dragFrom.current)
    panel.current.style.transform = `translateY(${dragBy.current}px)`
  }
  const onDragEnd = () => {
    if (dragFrom.current === null) return
    dragFrom.current = null
    // A sheet that asks before it closes (the post composer: "Släng inlägget?") stays open after
    // onClose — it must not stay where the finger left it, so the drag is undone either way.
    if (dragBy.current > 80) onClose()
    if (panel.current) panel.current.style.transform = ''
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [onClose])

  return (
    <div className={mobileOnly ? 'lg:hidden' : ''}>
      <button type="button" aria-label={closeLabel} onClick={onClose} className="fixed inset-0 z-[70] bg-ink/30" />
      <div
        ref={panel}
        id={id}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        style={keyboard}
        className="fixed inset-x-0 bottom-0 z-[80] max-h-[88dvh] overflow-y-auto overflow-x-hidden overscroll-contain rounded-t-card bg-paper shadow-dock px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-3"
      >
        <div className="mx-auto w-full max-w-[560px]">
          <div onTouchStart={onDragStart} onTouchMove={onDragMove} onTouchEnd={onDragEnd} onTouchCancel={onDragEnd} data-testid="sheet-grab" className="-mt-3 pt-3">
          <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-paper-3" aria-hidden="true" />
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate font-display text-[1.15rem] font-semibold leading-[1.2] text-ink">{label}</span>
            <button ref={closeButton} type="button" onClick={onClose} aria-label={closeLabel} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper-2 text-ink active:bg-paper-3 [touch-action:manipulation]">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
          </div>
          {children}
        </div>
      </div>
    </div>
  )
}

/**
 * How far the on-screen keyboard covers the bottom of the layout viewport (0 when it is closed, or
 * on a browser that shrinks the page itself), and the height left above it. null = no keyboard. Pinch
 * zoom also shrinks the visual viewport — it is ignored (scale > 1).
 */
export function useKeyboardInset(): { bottom: number; height: number } | null {
  const [box, setBox] = useState<{ bottom: number; height: number } | null>(null)
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null
    if (!vv) return
    const update = () => {
      const bottom = Math.round(window.innerHeight - vv.height - vv.offsetTop)
      setBox(bottom > 1 && vv.scale <= 1.01 ? { bottom, height: Math.round(vv.height) } : null)
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => { vv.removeEventListener('resize', update); vv.removeEventListener('scroll', update) }
  }, [])
  return box
}
