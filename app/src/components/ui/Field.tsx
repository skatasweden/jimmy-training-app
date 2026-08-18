import type { ReactNode } from 'react'

interface FieldProps {
  label: string
  htmlFor: string
  error?: string | null
  hint?: string
  children: ReactNode
}

/** Eyebrow label (mono, faint) + control + one-line message. */
export function Field({ label, htmlFor, error, hint, children }: FieldProps) {
  return (
    <div className="block">
      <label htmlFor={htmlFor} className="eyebrow eyebrow--faint mb-2 block">
        {label}
      </label>
      {children}
      {error ? (
        <p role="alert" className="mt-2 text-[0.85rem] text-danger">{error}</p>
      ) : hint ? (
        <p className="mt-2 text-[0.85rem] text-muted">{hint}</p>
      ) : null}
    </div>
  )
}
