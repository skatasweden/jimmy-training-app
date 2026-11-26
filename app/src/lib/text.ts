/**
 * Lets a long name break after its slashes. "Valfri kondition (cykel/löpning/rodd/airbike/simning/
 * längdskidor)" has no space inside the brackets, so a browser either pushes it past the screen or
 * (with the global `overflow-wrap: break-word`) cuts it mid-word — "längds|kidor". A zero-width
 * space after each slash gives it a better place to break; nothing changes on a wide screen.
 */
export function breakAfterSlash(text: string): string {
  return text.replace(/\/(?=\S)/g, '/​')
}
