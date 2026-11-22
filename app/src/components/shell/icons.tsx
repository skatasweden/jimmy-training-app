/**
 * The phone bottom bar's icons (spec: Erik 2026-11-22 — "the bottom menu has small buttons … make
 * it look more like Instagram"). One 24-unit grid, 1.75 stroke, `currentColor`. Each icon has two
 * states: outline when idle, solid when it is the page you are on — the bar shows where you are
 * by weight, not by colour or a label. Drawn for this app; no icon library.
 */
export type NavIconName = 'home' | 'search' | 'heart' | 'clock' | 'user'

const base = { width: 28, height: 28, viewBox: '0 0 24 24', 'aria-hidden': true, focusable: false } as const
const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

export function NavIcon({ name, active = false }: { name: NavIconName; active?: boolean }) {
  switch (name) {
    case 'home':
      return active ? (
        <svg {...base} data-icon="home" data-active="true">
          <path fill="currentColor" d="M12 2.6 2.75 10.3V21a.75.75 0 0 0 .75.75h5.75v-6.25h5.5v6.25h5.75a.75.75 0 0 0 .75-.75V10.3L12 2.6Z" />
        </svg>
      ) : (
        <svg {...base} data-icon="home">
          <path {...stroke} d="M3.5 10.6 12 3.6l8.5 7V21h-5.6v-6.2H9.1V21H3.5V10.6Z" />
        </svg>
      )
    case 'search':
      return (
        <svg {...base} data-icon="search" data-active={active ? 'true' : undefined}>
          <circle {...stroke} strokeWidth={active ? 2.75 : 1.75} cx="10.75" cy="10.75" r="6.75" />
          <path {...stroke} strokeWidth={active ? 2.75 : 1.75} d="m15.9 15.9 4.6 4.6" />
        </svg>
      )
    case 'heart':
      return (
        <svg {...base} data-icon="heart" data-active={active ? 'true' : undefined}>
          <path
            {...stroke}
            fill={active ? 'currentColor' : 'none'}
            d="M12 20.4s-8-4.9-8-10.6a4.6 4.6 0 0 1 8-3.1 4.6 4.6 0 0 1 8 3.1c0 5.7-8 10.6-8 10.6Z"
          />
        </svg>
      )
    case 'clock':
      return active ? (
        <svg {...base} data-icon="clock" data-active="true">
          <circle cx="12" cy="12" r="9.5" fill="currentColor" />
          <path fill="none" stroke="#f6f5f1" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" d="M12 6.75V12l3.5 2.25" />
        </svg>
      ) : (
        <svg {...base} data-icon="clock">
          <circle {...stroke} cx="12" cy="12" r="8.75" />
          <path {...stroke} d="M12 7v5l3.4 2.2" />
        </svg>
      )
    case 'user':
      return (
        <svg {...base} data-icon="user" data-active={active ? 'true' : undefined}>
          <circle {...stroke} fill={active ? 'currentColor' : 'none'} cx="12" cy="8.25" r="4" />
          <path {...stroke} fill={active ? 'currentColor' : 'none'} d="M4.25 20.75c.6-4 3.7-6.25 7.75-6.25s7.15 2.25 7.75 6.25H4.25Z" />
        </svg>
      )
  }
}
