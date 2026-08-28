import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { roleLanding } from '@/lib/auth'
import { useOrganizations, type MemberRole } from '@/hooks/useOrganizations'

/**
 * The organization's name IS the switcher (keyholder's pattern, Jimmy's tokens): display-font
 * name + chevron; open → every membership (role in mono eyebrow), current one marked. The
 * "all organizations" page (`/`) is a visible row in the account footer, not hidden in here.
 * `inline` (Meny sheet) expands in place; otherwise a paper popover on a hairline.
 */
export function OrgSwitcher({ current, inline = false, onNavigate }: { current: { id: string; name: string; is_personal?: boolean }; inline?: boolean; onNavigate?: () => void }) {
  const { t } = useTranslation(['common', 'org'])
  const orgs = useOrganizations()
  const [open, setOpen] = useState(false)
  const listId = useId()
  // The personal space first, then the rest by name (spec 2026-08-28 §1.3).
  const list = [...(orgs.data ?? [])].sort((a, b) => Number(b.is_personal) - Number(a.is_personal) || a.name.localeCompare(b.name, 'sv'))

  function go() {
    setOpen(false)
    onNavigate?.()
  }

  const rows = (
    <ul id={listId} className="divide-y divide-line-soft">
      {list.map((o) => {
        const isCurrent = o.id === current.id
        return (
          <li key={o.id}>
            <Link
              to={roleLanding(o.id, o.role)}
              onClick={go}
              aria-current={isCurrent ? 'true' : undefined}
              className={`flex min-h-[44px] items-center justify-between gap-3 py-2 text-[0.95rem] transition-colors duration-200 ${isCurrent ? 'text-ink font-medium' : 'text-muted hover:text-ink'}`}
            >
              <span className="truncate">{o.is_personal ? t('org:personal.name') : o.name}</span>
              <span className="eyebrow eyebrow--faint shrink-0">{t(`org:roles.${o.role as MemberRole}`)}</span>
            </Link>
          </li>
        )
      })}
    </ul>
  )

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={listId}
        aria-label={t('common:nav.switchOrg')}
        className="flex min-h-[44px] w-full items-center justify-between gap-2 text-left font-display text-[1.08rem] font-bold leading-tight text-ink"
      >
        <span className="truncate">{current.is_personal ? t('org:personal.name') : current.name}</span>
        <span aria-hidden="true" className={`shrink-0 text-[0.7rem] text-faint transition-transform duration-200 ${open ? 'rotate-180' : ''}`}>▼</span>
      </button>
      {open ? (
        inline ? (
          <div className="mt-1 border-t border-line-soft">{rows}</div>
        ) : (
          <>
            <button type="button" aria-label={t('common:nav.closeMenu')} onClick={() => setOpen(false)} className="fixed inset-0 z-40 cursor-default" />
            <div className="absolute left-0 right-0 top-full z-50 mt-2 max-h-[60dvh] overflow-y-auto rounded-[3px] border border-line bg-paper px-4 py-1">
              {rows}
            </div>
          </>
        )
      ) : null}
    </div>
  )
}
