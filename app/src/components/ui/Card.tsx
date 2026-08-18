import type { HTMLAttributes } from 'react'

/**
 * DESIGN.md Panel: paper ground framed by a hairline, 3px radius, no fill, no shadow — the start
 * page's dialog/ghost language as a form container. Forms & decisions — never data lists (those
 * are hairline rows, see `Rows`).
 */
export function Card({ className = '', ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={`bg-paper border border-line rounded p-6 md:p-8 ${className}`} {...props} />
}
