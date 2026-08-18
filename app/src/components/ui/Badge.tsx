import type { ReactNode } from 'react'

const variants = {
  accent: 'text-accent border-accent/30',
  ink: 'text-ink border-line',
  faint: 'text-faint border-line-soft',
} as const

/** Mono uppercase tag on a hairline — the start page's Instagram badge/eyebrow as a chip. */
export function Badge({ variant = 'accent', children }: { variant?: keyof typeof variants; children: ReactNode }) {
  return (
    <span className={`inline-block font-mono text-[0.68rem] uppercase tracking-[0.14em] leading-[1.3] rounded border px-[0.8em] py-[0.45em] ${variants[variant]}`}>
      {children}
    </span>
  )
}
