/**
 * A program in the feed (TrainProgramsPage): a square, edge to edge. With a cover it is the
 * photo. Without one it is a poster — the program's own name set large on the brand green — so
 * a feed of programs nobody has photographed still looks like a feed, not a column of grey boxes.
 * Decorative for assistive tech: the name is always adjacent text.
 */
export function ProgramPoster({ name, url }: { name: string; url: string | null | undefined }) {
  if (url) {
    return (
      <div className="aspect-square w-full overflow-hidden bg-paper-3" data-testid="program-poster">
        <img src={url} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" />
      </div>
    )
  }
  return (
    <div className="flex aspect-square w-full items-end bg-accent p-6" data-testid="program-poster" aria-hidden="true">
      <span className="font-display text-[clamp(2.2rem,11vw,3.6rem)] font-bold leading-[0.95] tracking-[-0.01em] text-paper [overflow-wrap:anywhere] line-clamp-4">{name}</span>
    </div>
  )
}
