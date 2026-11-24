import { useEffect, type ReactNode } from 'react'

/**
 * THE bottom overlay (DESIGN_SYSTEM.md): ink scrim, a paper sheet with 24px top corners, a grab
 * line, its name and a round close button; dvh-capped, safe-area padded, dialog semantics, closes on
 * Escape/scrim, locks body scroll. This is the ONLY overlay primitive; everything else on the
 * athlete surface is an inline panel. `mobileOnly` keeps the AppShell menu < lg.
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
        id={id}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="fixed inset-x-0 bottom-0 z-[80] max-h-[88dvh] overflow-y-auto overflow-x-hidden overscroll-contain rounded-t-card bg-paper shadow-dock px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-3"
      >
        <div className="mx-auto w-full max-w-[560px]">
          <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-paper-3" aria-hidden="true" />
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate font-display text-[1.15rem] font-semibold leading-[1.2] text-ink">{label}</span>
            <button type="button" onClick={onClose} autoFocus aria-label={closeLabel} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper-2 text-ink active:bg-paper-3 [touch-action:manipulation]">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
          {children}
        </div>
      </div>
    </div>
  )
}
