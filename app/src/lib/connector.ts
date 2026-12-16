/**
 * The MCP endpoint of this origin; with a key, the ready-made address an AI app's connector dialog
 * takes (it has no field for a header). Used by the desktop API page and by "Koppla din AI" — the
 * person never puts a key and an address together themselves.
 */
export function connectorUrl(key?: string | null): string {
  return `${window.location.origin}/api/v1/mcp${key ? `/${key}` : ''}`
}
