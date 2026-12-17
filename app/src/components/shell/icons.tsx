/**
 * The phone bottom bar's icons. Erik, 2026-11-22: "the symbols at the bottom cannot be that
 * similar to Instagram — make them fit training." So the set is drawn from the gym, not from a
 * social app:
 *
 *   dumbbell  Idag       — today's workout
 *   plan      Program    — the training plan on a clipboard
 *   star      Favoriter  — the workouts you starred (the same star as the toggle on a workout)
 *   feed      Flöde      — the training of the people you follow: a card with a pulse trace
 *                          (deliberately not a heart, a house or a magnifier)
 *   user      Konto      — you; opens the Konto sheet
 *
 * the notification bell in the phone's top row and the desktop sidebar:
 *
 *   bell      Notiser    — a bell hung from a bracket, clapper below: reads as a bell at 26px
 *                          (the earlier dome-on-a-base read as a hotel service bell) — spec
 *                          2026-11-26 social §5.1, bell-like, training-fitting
 *
 * and the rows of the Konto sheet:
 *
 *   gauge     Förmåga    — what you can do, as a dial
 *   user      Kontoinställningar
 *   chart     Historik   — what you have done, as rising bars
 *   link      Koppla din AI — two chain links (your AI hooked to your account); solid = a heavier stroke
 *
 * One 24-unit grid, 1.75 stroke, `currentColor`. Each icon has two states: outline when idle,
 * solid when it is the page you are on. Details inside a solid shape are drawn in the paper
 * colour. Drawn for this app; no icon library.
 */
export type NavIconName = 'dumbbell' | 'plan' | 'star' | 'feed' | 'chart' | 'user' | 'gauge' | 'bell' | 'link' | 'target' | 'sliders' | 'plus'

const PAPER = '#f6f5f1'
const base = { width: 26, height: 26, viewBox: '0 0 24 24', 'aria-hidden': true, focusable: false } as const
const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
const solid = { fill: 'currentColor', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

export function NavIcon({ name, active = false }: { name: NavIconName; active?: boolean }) {
  const shape = active ? solid : stroke
  const marker = { 'data-icon': name, 'data-active': active ? 'true' : undefined }
  switch (name) {
    case 'dumbbell':
      return (
        <svg {...base} {...marker}>
          <path {...stroke} strokeWidth={active ? 2.75 : 1.75} d="M9 12h6" />
          <rect {...shape} x="5.75" y="6.25" width="3.25" height="11.5" rx="1.1" />
          <rect {...shape} x="15" y="6.25" width="3.25" height="11.5" rx="1.1" />
          <rect {...shape} x="2.5" y="9" width="3.25" height="6" rx="1.1" />
          <rect {...shape} x="18.25" y="9" width="3.25" height="6" rx="1.1" />
        </svg>
      )
    case 'plan':
      return (
        <svg {...base} {...marker}>
          <path {...shape} d="M9 4.75H7a2 2 0 0 0-2 2V19a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V6.75a2 2 0 0 0-2-2h-2" />
          <rect {...shape} x="9" y="2.9" width="6" height="3.6" rx="1.1" />
          <path {...stroke} stroke={active ? PAPER : 'currentColor'} d="m8.6 12.1 1.3 1.3 2.3-2.5M14.2 12h1.4M8.75 16.5h6.85" />
        </svg>
      )
    case 'star':
      return (
        <svg {...base} {...marker}>
          <path {...shape} d="m12 3.4 2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6-4.4-4.2 6-.8L12 3.4Z" />
        </svg>
      )
    case 'feed':
      return (
        <svg {...base} {...marker}>
          <rect {...shape} x="3" y="4.5" width="18" height="15" rx="2.25" />
          <path {...stroke} stroke={active ? PAPER : 'currentColor'} d="M6 12.5h2.6l1.6-3.6 2.6 7 1.9-4.4H18" />
        </svg>
      )
    case 'gauge':
      return (
        <svg {...base} {...marker}>
          <path {...shape} d="M3.5 17.5a8.5 8.5 0 1 1 17 0v.5a1.25 1.25 0 0 1-1.25 1.25H4.75A1.25 1.25 0 0 1 3.5 18v-.5Z" />
          <path {...stroke} stroke={active ? PAPER : 'currentColor'} d="m12 15.5 3.6-4.6M7.4 12.6l.9.5M12 8.4v1M16.6 12.6l-.9.5" />
          <circle cx="12" cy="15.5" r="1.3" fill={active ? PAPER : 'currentColor'} />
        </svg>
      )
    case 'sliders':
      return (
        <svg {...base} {...marker}>
          <path {...stroke} strokeWidth={active ? 2.75 : 1.75} d="M4 7h16M4 12h16M4 17h16" />
          <circle {...shape} fill={active ? 'currentColor' : PAPER} cx="9" cy="7" r="2.1" />
          <circle {...shape} fill={active ? 'currentColor' : PAPER} cx="15.5" cy="12" r="2.1" />
          <circle {...shape} fill={active ? 'currentColor' : PAPER} cx="7.5" cy="17" r="2.1" />
        </svg>
      )
    case 'target':
      return (
        <svg {...base} {...marker}>
          <circle {...shape} cx="12" cy="12" r="8.75" />
          <circle {...stroke} stroke={active ? PAPER : 'currentColor'} cx="12" cy="12" r="5" />
          <circle cx="12" cy="12" r="1.5" fill={active ? PAPER : 'currentColor'} />
        </svg>
      )
    case 'link':
      return (
        <svg {...base} {...marker}>
          <path {...stroke} strokeWidth={active ? 2.75 : 1.75} d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" />
          <path {...stroke} strokeWidth={active ? 2.75 : 1.75} d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" />
        </svg>
      )
    case 'chart':
      return (
        <svg {...base} {...marker}>
          <rect {...shape} x="3.75" y="13" width="4" height="7.75" rx="1.1" />
          <rect {...shape} x="10" y="8.25" width="4" height="12.5" rx="1.1" />
          <rect {...shape} x="16.25" y="3.5" width="4" height="17.25" rx="1.1" />
        </svg>
      )
    case 'bell':
      return (
        <svg {...base} {...marker}>
          <path {...stroke} d="M8.25 3h7.5M12 3v1.75" />
          <path {...shape} d="M6.25 10.5a5.75 5.75 0 0 1 11.5 0v3c0 1.75.85 2.75 2 3.5v.75H4.25V17c1.15-.75 2-1.75 2-3.5v-3Z" />
          <circle {...solid} cx="12" cy="20.1" r="1.3" />
          <path {...stroke} stroke={active ? PAPER : 'currentColor'} d="M9.1 11a3 3 0 0 1 1.9-2.6" />
        </svg>
      )
    case 'plus':
      return (
        <svg {...base} {...marker}>
          <rect {...shape} x="3.5" y="3.5" width="17" height="17" rx="5" />
          <path {...stroke} stroke={active ? PAPER : 'currentColor'} strokeWidth={2} d="M12 8.25v7.5M8.25 12h7.5" />
        </svg>
      )
    case 'user':
      return (
        <svg {...base} {...marker}>
          <circle {...shape} cx="12" cy="8.25" r="4" />
          <path {...shape} d="M4.25 20.75c.6-4 3.7-6.25 7.75-6.25s7.15 2.25 7.75 6.25H4.25Z" />
        </svg>
      )
  }
}
