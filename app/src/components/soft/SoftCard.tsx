import type { HTMLAttributes } from 'react'
import { CARD } from './soft'

/** A form or a block of settings on the phone as a soft card (`CARD`): white, 24px corners, the card's shadow (2026-12-17). */
export function SoftCard({ className = '', ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={`${CARD} p-5 md:p-8 ${className}`} {...props} />
}

/** A round button for a card's actions: green-tint `accept` for the card's yes, a quiet pill otherwise; `loading` disables it. */
export function SoftButton({ kind = 'quiet', loading, disabled, className = '', ...props }: Omit<HTMLAttributes<HTMLButtonElement>, 'type'> & { kind?: 'accept' | 'quiet'; loading?: boolean; disabled?: boolean; type?: 'button' | 'submit' }) {
  const base = kind === 'accept' ? ACCEPT : QUIET
  return <button type={props.type ?? 'button'} className={`${base} ${className}`} disabled={disabled || loading} aria-busy={loading || undefined} {...props} />
}

const ACCEPT = 'flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-accent px-5 text-[0.95rem] font-semibold text-paper transition-transform duration-150 active:scale-[0.97] disabled:opacity-50 [touch-action:manipulation]'
const QUIET = 'flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-paper-2 px-5 text-[0.95rem] font-medium text-ink transition-transform duration-150 active:scale-[0.97] active:bg-paper-3 disabled:opacity-50 [touch-action:manipulation]'
