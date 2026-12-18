/**
 * Tests only: a `window.matchMedia` that answers `(min-width: Npx)` queries for a chosen width,
 * so a component test can render the desktop layout (jsdom has no matchMedia — "the phone").
 * `resize(w)` changes the width and fires `change` on every query whose answer changed.
 */
type Listener = (e: { matches: boolean; media: string }) => void

const original = typeof window !== 'undefined' ? window.matchMedia : undefined

export function mockViewport(width: number) {
  let w = width
  const lists: Array<{ media: string; listeners: Set<Listener>; last: boolean }> = []
  const evaluate = (media: string) => {
    const min = /min-width:\s*(\d+)px/.exec(media)
    const max = /max-width:\s*(\d+)px/.exec(media)
    if (!min && !max) return false // not a width query (reduced motion, standalone): the default answer
    return (!min || w >= Number(min[1])) && (!max || w <= Number(max[1]))
  }
  window.matchMedia = ((media: string) => {
    const entry = { media, listeners: new Set<Listener>(), last: evaluate(media) }
    lists.push(entry)
    return {
      media,
      get matches() { return evaluate(media) },
      onchange: null,
      addEventListener: (_: string, l: Listener) => entry.listeners.add(l),
      removeEventListener: (_: string, l: Listener) => entry.listeners.delete(l),
      addListener: (l: Listener) => entry.listeners.add(l),
      removeListener: (l: Listener) => entry.listeners.delete(l),
      dispatchEvent: () => true,
    } as unknown as MediaQueryList
  }) as typeof window.matchMedia
  return {
    resize(next: number) {
      w = next
      for (const e of lists) {
        const now = evaluate(e.media)
        if (now !== e.last) {
          e.last = now
          for (const l of [...e.listeners]) l({ matches: now, media: e.media })
        }
      }
    },
  }
}

/** Back to jsdom's default: no matchMedia (the phone). */
export function unmockViewport() {
  if (original) window.matchMedia = original
  else delete (window as { matchMedia?: unknown }).matchMedia
}
