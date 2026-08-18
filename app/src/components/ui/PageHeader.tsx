import type { ReactNode } from 'react'

export function PageHeader({ eyebrow, title, actions }: { eyebrow?: string; title: string; actions?: ReactNode }) {
  return (
    <header className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow ? <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-text-muted/45">{eyebrow}</p> : null}
        <h1 className="font-display font-black text-[clamp(32px,4vw,54px)] tracking-[-0.04em] text-brown leading-[1.05]">{title}</h1>
      </div>
      {actions ? <div className="flex items-center gap-3">{actions}</div> : null}
    </header>
  )
}
