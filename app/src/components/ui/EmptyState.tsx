import type { ReactNode } from 'react'
import { Card } from './Card'

/** One calm sentence + (optionally) one action — the only place explanatory text is allowed on a surface (law § 9). */
export function EmptyState({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <Card className="text-center py-9 px-5">
      <p className="text-sm font-medium text-text-body leading-[1.62]">{text}</p>
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </Card>
  )
}
