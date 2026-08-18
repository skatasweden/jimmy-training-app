/**
 * The only redirect targets we ever follow after login are same-origin RELATIVE paths. Anything
 * else — protocol-relative `//host`, backslash tricks, absolute URLs, CR/LF — collapses to the
 * fallback. Used by ProtectedRoute (writes ?redirect=) and LoginPage (reads it).
 */
export function safeRedirectPath(value: string | null | undefined, fallback = '/'): string {
  if (!value) return fallback
  if (!value.startsWith('/')) return fallback
  if (value.startsWith('//') || value.startsWith('/\\')) return fallback
  if (/[\r\n]/.test(value)) return fallback
  return value
}
