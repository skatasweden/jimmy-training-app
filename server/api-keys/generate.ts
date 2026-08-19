/**
 * Integration API key format — `fs_live_<base64url(32 random bytes)>` (spec D1). One constant
 * for the prefix; the auth middleware branches on it WITHOUT a DB round-trip. Only the sha256 hex
 * hash is stored (api_keys.token_hash UNIQUE); the raw key is returned once at mint and never
 * logged. Web Crypto only — this is workerd code (docs/RUNTIME-PARITY.md), never `node:crypto`.
 */

export const API_KEY_PREFIX = 'fs_live_'
/** token_prefix shown in lists: `fs_live_` + the first 6 random chars (never enough to guess). */
export const TOKEN_PREFIX_LENGTH = API_KEY_PREFIX.length + 6
const RANDOM_BYTES = 32

function toBase64Url(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** sha256 hex of a raw key — THE one hashing implementation (mint + auth lookup). */
export async function hashToken(raw: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function generateApiKey(): Promise<{ raw: string; hash: string; prefix: string }> {
  const random = new Uint8Array(RANDOM_BYTES)
  crypto.getRandomValues(random)
  const raw = `${API_KEY_PREFIX}${toBase64Url(random)}`
  return { raw, hash: await hashToken(raw), prefix: raw.slice(0, TOKEN_PREFIX_LENGTH) }
}

export function isApiKeyToken(token: string): boolean {
  return token.startsWith(API_KEY_PREFIX)
}
