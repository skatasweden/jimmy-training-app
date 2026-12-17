/**
 * Soft cards — the shapes of the training surface on the phone (DESIGN_SYSTEM.md "Soft cards"):
 * white cards resting on the paper, full pills for actions, one green per screen. Class recipes,
 * so a link and a button can wear the same shape.
 */

/** A card: white, 24px corners, one low ink-tinted shadow. */
export const CARD = 'rounded-card bg-surface shadow-card'
/**
 * A list as one card (2026-12-17): the rows sit inside the white card, divided by soft lines —
 * never a hairline list straight on the paper. Each row pads itself with `LIST_ROW_PAD`.
 */
export const LIST_CARD = 'm-0 list-none overflow-hidden rounded-card bg-surface p-0 shadow-card divide-y divide-line-soft'
/** The side padding of a row inside a `LIST_CARD`. */
export const LIST_ROW_PAD = 'px-5'
/** The ONE green action of a screen: a full pill, 56px. */
export const PRIMARY = 'flex min-h-[56px] w-full items-center justify-center gap-2 rounded-full bg-accent px-6 text-[1.05rem] font-semibold text-paper transition-transform duration-150 active:scale-[0.98] disabled:opacity-50 [touch-action:manipulation]'
const QUIET_BASE = 'flex items-center justify-center gap-2 rounded-full bg-paper-2 font-medium text-ink transition-transform duration-150 active:scale-[0.97] active:bg-paper-3 disabled:opacity-50 [touch-action:manipulation]'
/** A quiet action beside or under it: a soft pill, 48px. */
export const QUIET = `${QUIET_BASE} min-h-[48px] px-5 text-[0.95rem]`
/** The same pill where several share one narrow row: tighter, never wraps. */
export const QUIET_TIGHT = `${QUIET_BASE} min-h-[48px] min-w-0 flex-1 whitespace-nowrap px-2 text-[0.92rem]`
/** QUIET_TIGHT's green twin — the row's yes where two pills share one narrow row (Visa innehåll · Följ on a program). */
export const ACCEPT_TIGHT = 'flex min-h-[48px] min-w-0 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-accent px-2 text-[0.92rem] font-semibold text-paper transition-transform duration-150 active:scale-[0.97] disabled:opacity-50 [touch-action:manipulation]'
/** A smaller quiet pill for the tools of a card (44px). */
export const QUIET_SMALL = `${QUIET_BASE} min-h-[44px] px-4 text-[0.9rem]`
/** A small pill that starts something from a list row: green-tinted, so it reads as the row's action without being the screen's green button. */
export const START_SMALL = 'flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-full bg-accent-tint px-4 text-[0.9rem] font-semibold text-accent transition-transform duration-150 active:scale-[0.97] disabled:opacity-50 [touch-action:manipulation]'
/** The small pill that says yes (Acceptera beside Avböj): solid green, so the answer that moves things on stands out from the quiet one. */
export const ACCEPT_SMALL = 'flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-accent px-4 text-[0.9rem] font-semibold text-paper transition-transform duration-150 active:scale-[0.97] disabled:opacity-50 [touch-action:manipulation]'
/** The small pill that throws something away (Släng, Ja, ta bort): solid in the one error colour, so the destructive answer never looks like the quiet one beside it. */
export const DANGER_SMALL = 'flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-danger px-4 text-[0.9rem] font-semibold text-paper transition-transform duration-150 active:scale-[0.97] disabled:opacity-50 [touch-action:manipulation]'
/** A round quiet button holding one icon (48px). */
export const QUIET_ICON = `${QUIET_BASE} h-12 w-12 shrink-0`
/** A fact about a thing ("ca 45 min", "4 övningar"): a small tinted chip, never tappable. */
export const FACT = 'inline-flex items-center gap-1.5 rounded-chip bg-accent-tint px-2.5 py-1.5 text-[0.85rem] font-medium leading-none text-accent'
/** The same pill on a green card: paper with green text. */
export const PRIMARY_ON_GREEN = 'flex min-h-[56px] w-full items-center justify-center gap-2 rounded-full bg-paper px-6 text-[1.05rem] font-semibold text-accent transition-transform duration-150 active:scale-[0.98] [touch-action:manipulation]'
/** A search above a list on the phone: a white round field with the card's shadow (Favoritpass, 2026-12-17). 16px so it never zooms. */
export const SEARCH = 'block min-h-[48px] w-full rounded-full bg-surface px-5 font-body text-[16px] text-ink shadow-card outline-none placeholder:text-faint focus-visible:ring-2 focus-visible:ring-ink/20'
