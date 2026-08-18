import type { HTMLAttributes } from 'react'

/** DESIGN.md Card: white, 1.5px border, 18px radius. Decisions & panels — never data sheets. */
export function Card({ className = '', ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={`bg-white border-[1.5px] border-border rounded-[18px] p-6 md:p-7 ${className}`} {...props} />
}
