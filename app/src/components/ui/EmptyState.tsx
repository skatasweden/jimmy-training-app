import type { ReactNode } from 'react'

/** One calm sentence + (optionally) one action — the only place explanatory text is allowed on a surface (law § 9). Hairline-framed like a start-page row, not a box. */
export function EmptyState({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <div className="border-y border-line py-9 px-1 text-center">
      <p className="text-[0.95rem] text-muted leading-[1.65] max-w-[46ch] mx-auto">{text}</p>
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  )
}
