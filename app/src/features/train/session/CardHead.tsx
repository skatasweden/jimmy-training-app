import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { breakAfterSlash } from '@/lib/text'
import { CheckIcon, MoreIcon } from './icons'

/** A name that may be longer than the screen: "Muskelfri-vändning" breaks with a hyphen where the language allows it, never in the middle of a syllable. */
export const NAME = 'hyphens-auto [hyphenate-limit-chars:12_5_4]'

/** A card of the session: white, always open. The page stops it under its own header when it is jumped to. */
export const SESSION_CARD = 'scroll-mt-[86px] overflow-hidden rounded-card bg-surface shadow-card'

/** The top of a card: the name, how far it has come, and the menu that holds everything rare about it. */
export function CardHead({ title, count, done, note, onMenu }: {
  title: string
  /** "2 av 5". null = nothing to count. */
  count: string | null
  done: boolean
  /** Under the name: "I stället för …", "Hoppade över". */
  note?: ReactNode
  onMenu: () => void
}) {
  const { t } = useTranslation('sessions')
  return (
    <div className="flex items-start gap-1 pb-3 pl-5 pr-1.5 pt-2">
      {/* the first line of the name stands level with the count and the dots */}
      <div className="min-w-0 flex-1 pt-3 min-[351px]:pt-2.5">
        <h3 className={`${NAME} font-display text-[1.26rem] font-semibold leading-[1.15] tracking-[-0.02em] text-ink min-[351px]:text-[1.5rem]`}>{breakAfterSlash(title)}</h3>
        {note ? <p className="mt-1 text-[0.9rem] leading-[1.35] text-muted">{note}</p> : null}
      </div>
      {count ? (
        <span className={`flex min-h-[48px] shrink-0 items-center gap-1 whitespace-nowrap pl-2 text-[0.88rem] tabular-nums ${done ? 'font-semibold text-accent' : 'text-muted'}`} data-testid="card-count">
          {done ? <CheckIcon size={18} className="animate-pop" /> : null}{count}
        </span>
      ) : null}
      <button type="button" onClick={onMenu} aria-haspopup="dialog" aria-label={t('view.more', { name: title })} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-muted active:bg-paper-2 [touch-action:manipulation]"><MoreIcon size={22} /></button>
    </div>
  )
}

/** What to do, in the large; what the maker wrote about it under it. */
export const ASK = 'font-display text-[1.25rem] font-semibold leading-[1.25] tracking-[-0.01em] tabular-nums text-ink'
