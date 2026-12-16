/**
 * A double tap moves the session one step, never two (the owner's list §10 scenario 12). Every
 * action that moves the player on — Klar, Hoppa över, Nästa, Tillbaka, skip the rest, end the set
 * — goes through ONE guard: a second such tap within `ms` of the first is dropped. The second tap
 * of a double tap lands on whatever button the first one brought up (often the next set's "Klar"
 * in the same place), so a guard per button would not be enough.
 *
 * `ms` is a setting so the page's tests can tap through a workout without waiting.
 */
export const tapGuard = { ms: 450 }

export function createTapGuard(): <A extends unknown[]>(fn: (...args: A) => void) => (...args: A) => void {
  let last = -Infinity
  return (fn) => (...args) => {
    const now = Date.now()
    if (now - last < tapGuard.ms) return
    last = now
    fn(...args)
  }
}
