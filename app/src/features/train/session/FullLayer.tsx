import { useEffect, useRef, type ReactNode } from 'react'
import { useKeyboardInset } from '@/components/ui/Sheet'
import { CloseIcon } from './icons'

/**
 * One thing on the whole screen, over the session page and under the clocks (z 55): the module of a
 * set, or an exercise's film. X at the top left closes it, so does Escape. The focus moves into it and
 * goes back to the row that opened it, without moving the page: the person comes back to the very
 * place they left. While the phone's keyboard is up the layer ends above it, so the button at its
 * bottom stays in reach.
 */
export function FullLayer({ label, closeLabel, onClose, action, testId, children }: {
  label: string
  closeLabel: string
  onClose: () => void
  /** Something at the top right. */
  action?: ReactNode
  testId: string
  children: ReactNode
}) {
  const layer = useRef<HTMLDivElement>(null)
  const keyboard = useKeyboardInset()
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    layer.current?.focus({ preventScroll: true })
    return () => { if (opener?.isConnected) opener.focus({ preventScroll: true }) }
  }, [])
  return (
    <div
      ref={layer} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} data-testid={testId}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}
      style={keyboard ? { bottom: keyboard.bottom } : undefined}
      className="fixed inset-0 z-[55] animate-rise overflow-y-auto overflow-x-hidden overscroll-contain bg-paper outline-none"
    >
      <div className="mx-auto flex min-h-full max-w-[560px] flex-col px-4 pt-[calc(0.5rem+env(safe-area-inset-top))]">
        <div className="-mx-1 flex items-center justify-between">
          <button type="button" onClick={onClose} aria-label={closeLabel} className="flex h-12 w-12 items-center justify-center rounded-full text-ink active:bg-paper-2 [touch-action:manipulation]"><CloseIcon /></button>
          {action}
        </div>
        {children}
      </div>
    </div>
  )
}
