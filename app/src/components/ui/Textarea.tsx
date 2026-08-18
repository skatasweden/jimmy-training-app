import type { TextareaHTMLAttributes } from 'react'

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean
}

/** The `Input` recipe as a textarea: 16px, paper on a hairline, focus turns the hairline ink. Vertical resize only. */
export function Textarea({ invalid, className = '', rows = 4, ...props }: TextareaProps) {
  const base =
    'w-full font-body text-[16px] leading-[1.55] text-ink bg-paper border rounded px-[14px] py-[11px] outline-none focus-visible:outline-none transition-colors duration-[250ms] placeholder:text-faint focus:border-ink disabled:opacity-60 disabled:bg-paper-2 resize-y'
  const border = invalid ? 'border-danger' : 'border-line'
  return <textarea aria-invalid={invalid || undefined} rows={rows} className={`${base} ${border} ${className}`} {...props} />
}
