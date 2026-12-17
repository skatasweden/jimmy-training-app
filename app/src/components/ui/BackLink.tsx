import { Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useOrgHref } from '@/lib/org-href'

/** Router state carried by drill-down links so the target editor can point back at its parent. */
export interface FromState {
  /** Display name of the parent ("12 veckors uppvärmningsprotokoll"). */
  label: string
  /** Org-relative path of the parent editor ('/train/build/programs/<id>'). */
  to: string
}

/**
 * THE back link for the coach editors (spec 2026-08-28 §2.3). When the page was reached via a
 * drill-down link carrying `state.from`, it points back at that parent by name; otherwise it
 * falls back to the list page (deep links, reloads — router state does not survive a reload).
 */
export function BackLink({ fallbackTo }: { fallbackTo: string }) {
  const { t } = useTranslation('common')
  const href = useOrgHref()
  const location = useLocation()
  const from = (location.state as { from?: FromState } | null)?.from
  if (from?.to && from.label) {
    return <Link to={href(from.to)} className="link-arrow">{t('actions.backTo', { name: from.label })}</Link>
  }
  return <Link to={href(fallbackTo)} className="link-arrow">{t('actions.back')}</Link>
}
