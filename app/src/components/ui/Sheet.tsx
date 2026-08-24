import { useEffect, type ReactNode } from 'react'

/**
 * THE bottom overlay (DESIGN_SYSTEM.md) — extracted from AppShell's MenuSheet: ink/20 scrim,
 * paper sheet on a top hairline, dvh-capped, safe-area padded, dialog semantics, closes on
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
      <button type="button" aria-label={closeLabel} onClick={onClose} className="fixed inset-0 z-40 bg-ink/20" />
      <div
        id={id}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] overflow-y-auto rounded-t-[3px] border-t border-line bg-paper px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-3"
      >
        <div className="mx-auto w-full max-w-[560px]">
          <div className="flex items-center justify-between border-b border-line-soft pb-3">
            <span className="eyebrow eyebrow--faint">{label}</span>
            <button type="button" onClick={onClose} autoFocus className="min-h-[44px] text-[0.9rem] text-muted hover:text-ink">
              {closeLabel}
            </button>
          </div>
          {children}
        </div>
      </div>
    </div>
  )
}
