import type { ReactNode } from 'react'
import { LIST_ROW_PAD } from '@/components/soft/soft'
import { BackLink } from '@/components/ui/BackLink'

/**
 * The shapes the builders share (Skapa, 2026-12-17) — the phone pages' own: the big title on the
 * paper, a muted lead, white cards, 64px rows with a chevron. Never the hairline coach look.
 */
export const H1 = 'mt-1 text-[clamp(2rem,1.5rem+2vw,2.6rem)] leading-[1.05]'
export const LEAD = 'mt-3 text-[0.95rem] leading-[1.6] text-muted'
export const H2 = 'font-display text-[1.35rem] leading-[1.15] text-ink'
export const LABEL = 'mb-2 block text-[0.95rem] font-medium text-ink'
export const META = 'text-[0.85rem] leading-[1.4] text-muted'
export const ROW = `flex min-h-[72px] items-center gap-4 ${LIST_ROW_PAD} py-3 text-left [touch-action:manipulation] active:bg-paper-2 transition-colors duration-150 lg:hover:bg-paper`
/** A section of a builder: its heading on the paper, the card under it. */
export const SECTION = 'mt-8 space-y-3'

export function Chevron() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-faint">
      <path d="m9 6 6 6-6 6" />
    </svg>
  )
}

/**
 * The top of a builder page: the back link, the title with an optional action beside it (a small
 * pill — the screen's one green stays for the real yes), the lead and the save state under it.
 */
export function BuildTop({ back, title, action, lead, status }: { back?: string; title: ReactNode; action?: ReactNode; lead?: ReactNode; status?: ReactNode }) {
  return (
    <header className="mb-6">
      {back ? <p className="flex min-h-[44px] items-center">{<BackLink fallbackTo={back} />}</p> : null}
      <div className="flex items-start justify-between gap-3">
        <h1 className={`${H1} min-w-0 break-words`}>{title}</h1>
        {action ? <div className="mt-2 shrink-0">{action}</div> : null}
      </div>
      {lead ? <p className={LEAD}>{lead}</p> : null}
      {status ? <div className="mt-2 min-h-[20px]">{status}</div> : null}
    </header>
  )
}

/** A section heading on the paper, with an optional action on its right. */
export function SectionHead({ title, action, id }: { title: ReactNode; action?: ReactNode; id?: string }) {
  return (
    <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <h2 id={id} className={H2}>{title}</h2>
      {action}
    </div>
  )
}

/** A thumbnail for a list row: the image, or the first letter on paper. Decorative. */
export function Thumb({ url, name, shape = 'square' }: { url: string | null | undefined; name: string; shape?: 'square' | 'wide' }) {
  const box = shape === 'wide' ? 'h-[54px] w-[72px]' : 'h-[56px] w-[56px]'
  return (
    <span className={`${box} flex shrink-0 items-center justify-center overflow-hidden rounded-control bg-paper-2`} aria-hidden="true">
      {url ? <img src={url} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" /> : <span className="font-display text-[1.35rem] leading-none text-faint">{(name.trim()[0] ?? '·').toUpperCase()}</span>}
    </span>
  )
}

/** Several choices as the soft pills (the multi twin of `Pills`): the chosen ones ink. */
export function MultiPills<T extends string>({ label, options, values, onChange, render }: { label: string; options: readonly T[]; values: readonly T[]; onChange: (v: T[]) => void; render: (v: T) => string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = values.includes(o)
        return (
          <button key={o} type="button" aria-pressed={on} onClick={() => onChange(on ? values.filter((v) => v !== o) : [...values, o])}
            className={`min-h-[44px] rounded-full px-4 text-[0.95rem] font-medium [touch-action:manipulation] active:scale-[0.97] ${on ? 'bg-ink text-paper' : 'bg-paper-2 text-ink'}`}>
            {render(o)}
          </button>
        )
      })}
    </div>
  )
}

/** ⋯ — the editor's menu (Duplicera · Ta bort). */
export function MoreIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" />
    </svg>
  )
}
