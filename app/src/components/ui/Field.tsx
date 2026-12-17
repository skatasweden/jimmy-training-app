import { createContext, useContext, type ReactNode } from 'react'

/**
 * `soft` (the builders under Skapa, 2026-12-17): the label in the body face, sentence case — the
 * phone pages' labels — instead of the mono eyebrow. Provided once by `BuildLayout`.
 */
export const FieldTone = createContext<'line' | 'soft'>('line')
/** The label class for the current tone — for a label that is not a `Field` (a group of pills). */
export function useFieldLabel(): string {
  return useContext(FieldTone) === 'soft' ? 'mb-2 block text-[0.95rem] font-medium text-ink' : 'eyebrow eyebrow--faint mb-2 block'
}

interface FieldProps {
  label: string
  htmlFor: string
  error?: string | null
  hint?: string
  children: ReactNode
}

/** Eyebrow label (mono, faint — or the soft tone's sentence case) + control + one-line message. */
export function Field({ label, htmlFor, error, hint, children }: FieldProps) {
  const labelClass = useFieldLabel()
  return (
    <div className="block">
      <label htmlFor={htmlFor} className={labelClass}>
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
