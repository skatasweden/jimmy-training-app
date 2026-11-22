/**
 * The phone bottom bar's icons. Erik, 2026-11-22: "the symbols at the bottom cannot be that
 * similar to Instagram — make them fit training." So the set is drawn from the gym, not from a
 * social app:
 *
 *   dumbbell  Idag       — today's workout
 *   plan      Program    — the training plan on a clipboard
 *   star      Favoriter  — the workouts you starred (the same star as the toggle on a workout)
 *   chart     Historik   — what you have done, as rising bars
 *   user      Konto      — you
 *
 * One 24-unit grid, 1.75 stroke, `currentColor`. Each icon has two states: outline when idle,
 * solid when it is the page you are on. Details inside a solid shape are drawn in the paper
 * colour. Drawn for this app; no icon library.
 */
export type NavIconName = 'dumbbell' | 'plan' | 'star' | 'chart' | 'user'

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
    case 'chart':
      return (
        <svg {...base} {...marker}>
          <rect {...shape} x="3.75" y="13" width="4" height="7.75" rx="1.1" />
          <rect {...shape} x="10" y="8.25" width="4" height="12.5" rx="1.1" />
          <rect {...shape} x="16.25" y="3.5" width="4" height="17.25" rx="1.1" />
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
