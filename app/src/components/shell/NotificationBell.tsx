import { NavLink } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'
import { useUnreadNotifications } from '@/hooks/useSocial'
import { NavIcon } from './icons'

/**
 * The bell (spec 2026-11-26 social §5.1, §5.3): a link to `/o/:orgId/train/notifications` with the
 * unread count on a small green badge — in the phone's sticky top row and at the top of the desktop
 * sidebar. The count comes from `useUnreadNotifications` (Realtime + a slow poll), so it moves the
 * moment someone asks to follow you or says yes.
 */
export function NotificationBell({ spaceId }: { spaceId: string }) {
  const { t } = useTranslation('social')
  const { user } = useAuth()
  const unread = useUnreadNotifications(user?.id).data ?? 0
  const label = unread > 0 ? t('notifications.bellUnread', { count: unread }) : t('notifications.bell')
  return (
    <NavLink
      to={`/o/${spaceId}/train/notifications`}
      aria-label={label}
      data-testid="notification-bell"
      className={({ isActive }) => `relative -mr-2 flex h-12 w-12 shrink-0 items-center justify-center rounded-full [touch-action:manipulation] transition-transform duration-150 active:scale-95 ${isActive ? 'text-ink' : 'text-muted hover:text-ink'}`}
    >
      {({ isActive }) => (
        <>
          <NavIcon name="bell" active={isActive} />
          {unread > 0 ? (
            <span
              aria-hidden="true"
              data-testid="notification-badge"
              className="absolute -right-1 top-[1px] flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-[5px] text-[0.68rem] font-semibold leading-none tabular-nums text-paper ring-2 ring-paper"
            >
              {unread > 9 ? '9+' : unread}
            </span>
          ) : null}
        </>
      )}
    </NavLink>
  )
}
