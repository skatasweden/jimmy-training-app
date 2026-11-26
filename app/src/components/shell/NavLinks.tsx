import { Link, useLocation } from 'react-router-dom'
import { isLeafActive, type NavGroup, type NavLeaf } from './nav-tree'

/** Grouped nav list shared by the sidebar and the Meny sheet — eyebrow heading + hairline-marked links. */
export function NavGroups({ groups, dense = false, onNavigate }: { groups: NavGroup[]; dense?: boolean; onNavigate?: () => void }) {
  return (
    <>
      {groups.map((g) => (
        <section key={g.id} aria-label={g.label}>
          <p className="eyebrow eyebrow--faint mb-2">{g.label}</p>
          <ul className={dense ? '' : 'divide-y divide-line-soft'}>
            {g.leaves.map((l) => (
              <li key={l.key}>
                <NavLeafLink leaf={l} dense={dense} onNavigate={onNavigate} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  )
}

function NavLeafLink({ leaf, dense, onNavigate }: { leaf: NavLeaf; dense: boolean; onNavigate?: () => void }) {
  const size = dense ? 'min-h-[40px] text-[0.95rem]' : 'min-h-[44px] text-[1rem]'
  const { pathname } = useLocation()
  // NavLink's own match, widened by `alsoActive` (NavLink cannot be told it is active elsewhere)
  const active = isLeafActive(leaf, pathname)
  return (
    <Link
      to={leaf.to}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={`flex items-center border-l pl-3 transition-colors duration-200 ${size} ${active ? 'border-ink text-ink font-medium' : 'border-transparent text-muted hover:text-ink'}`}
    >
      {leaf.label}
    </Link>
  )
}
