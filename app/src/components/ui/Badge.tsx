import type { ReactNode } from 'react'

const variants = {
  accent: 'bg-accent-light text-accent-dark',
  pass: 'bg-[rgba(45,122,79,.12)] text-pass',
  ink: 'bg-table-expanded text-text-body',
} as const

export function Badge({ variant = 'accent', children }: { variant?: keyof typeof variants; children: ReactNode }) {
  return (
    <span className={`inline-block text-[11px] font-bold tracking-[0.08em] uppercase rounded-[6px] px-3 py-[5px] leading-[1.3] ${variants[variant]}`}>
      {children}
    </span>
  )
}
