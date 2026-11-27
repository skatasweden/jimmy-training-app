import type { Ref } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * The chip of pull to refresh (`usePullToRefresh`) — phone only. It waits hidden under the top row
 * (z below it) and the hook moves it down with the finger, without a React render: a white soft
 * chip with a round arrow that turns as it comes, green once letting go will refresh, spinning
 * while the answers come in. `data-state` (idle · pulling · ready · refreshing) is set by the hook
 * and drives the look. The screen reader hears "Uppdaterar …" while it runs.
 */
export function PullIndicator({ ref, refreshing }: { ref: Ref<HTMLDivElement>; refreshing: boolean }) {
  const { t } = useTranslation('common')
  return (
    <>
      <div
        ref={ref}
        aria-hidden="true"
        data-testid="pull-indicator"
        className="group pointer-events-none fixed left-1/2 top-[8px] z-[29] -ml-5 flex h-10 w-10 items-center justify-center rounded-full bg-surface text-muted opacity-0 shadow-card transition-[transform,opacity] duration-200 ease-out motion-reduce:transition-none data-[state=pulling]:opacity-100 data-[state=ready]:text-accent data-[state=ready]:opacity-100 data-[state=refreshing]:text-accent data-[state=refreshing]:opacity-100 lg:hidden"
      >
        <svg
          width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"
          className="motion-safe:group-data-[state=refreshing]:animate-spin"
          style={refreshing ? undefined : { transform: 'rotate(var(--pull-turn, 0deg))' }}
        >
          <path d="M19 12a7 7 0 1 1-2.05-4.95L19 9" />
          <path d="M19 4v5h-5" />
        </svg>
      </div>
      <p role="status" className="sr-only">{refreshing ? t('refresh.updating') : ''}</p>
    </>
  )
}
