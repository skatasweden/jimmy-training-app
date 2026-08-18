import type { InputHTMLAttributes } from 'react'

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean
}

/** Paper field on a hairline: 16px (never zooms on mobile), 3px radius, focus = the hairline turns ink (no ring). */
export function Input({ invalid, className = '', ...props }: InputProps) {
  const base =
    'w-full font-body text-[16px] text-ink bg-paper border rounded px-[14px] py-[11px] outline-none focus-visible:outline-none transition-colors duration-[250ms] placeholder:text-faint focus:border-ink disabled:opacity-60 disabled:bg-paper-2'
  const border = invalid ? 'border-danger' : 'border-line'
  return <input aria-invalid={invalid || undefined} className={`${base} ${border} ${className}`} {...props} />
}
