import type { ReactNode } from 'react'

interface FieldProps {
  label: string
  htmlFor: string
  error?: string | null
  hint?: string
  children: ReactNode
}

/** Eyebrow label + control + one-line message (brandbook `.field`, `.field.err`). */
export function Field({ label, htmlFor, error, hint, children }: FieldProps) {
  return (
    <div className="block">
      <label htmlFor={htmlFor} className="mb-[6px] block text-[11px] font-bold uppercase tracking-[0.08em] text-text-muted/70">
        {label}
      </label>
      {children}
      {error ? (
        <p role="alert" className="mt-[6px] text-[13px] font-medium text-accent-dark">{error}</p>
      ) : hint ? (
        <p className="mt-[6px] text-[13px] font-medium text-text-muted">{hint}</p>
      ) : null}
    </div>
  )
}
