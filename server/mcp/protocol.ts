/**
 * The MCP wire protocol for a tools-only server — pure (no HTTP framework, no DB): one JSON-RPC
 * message in, one reply out (spec 2026-11-23 §4.7). Streamable HTTP, stateless: no session id, no
 * SSE stream, every request answered with one JSON object.
 *
 * Two protocol eras are served on the same endpoint (modelcontextprotocol.io, "Versioning and
 * Compatibility" — a dual-era server):
 *
 *   modern  2026-07-28            no handshake. Every request carries its protocol version in
 *                                 `params._meta["io.modelcontextprotocol/protocolVersion"]` (and in
 *                                 the MCP-Protocol-Version header). `server/discover`, `tools/list`,
 *                                 `tools/call`. Results carry `resultType: "complete"`.
 *   legacy  2025-11-25 … 03-26    `initialize` → `notifications/initialized` → `tools/list` /
 *                                 `tools/call` / `ping`. No session is minted, so nothing has to be
 *                                 remembered between the POSTs.
 *
 * How a request picks its era: `initialize` is legacy; a request with the `_meta` protocol version,
 * or with the header set to the modern version, is modern; `server/discover` exists only in the
 * modern era; everything else is legacy.
 *
 * Deliberately lenient where it cannot hurt a conforming client: a modern request may leave out
 * the mirrored headers (MCP-Protocol-Version, Mcp-Method, Mcp-Name) and `clientCapabilities` — the
 * server relies on none of them. A header that is PRESENT and disagrees with the body is refused
 * (-32020), as the specification requires.
 */
import { V1_VERSION } from '../api-v1/openapi.js'

export const MODERN_VERSION = '2026-07-28'
export const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const
export const SUPPORTED_VERSIONS: readonly string[] = [MODERN_VERSION, ...LEGACY_VERSIONS]

export const SERVER_INFO = { name: 'finsksisu', title: 'Finsk Sisu', version: V1_VERSION } as const

const META_VERSION = 'io.modelcontextprotocol/protocolVersion'
const META_SERVER_INFO = 'io.modelcontextprotocol/serverInfo'

/** JSON-RPC 2.0 codes plus the two the MCP specification defines for the transport. */
export const RPC = {
  parseError: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  headerMismatch: -32020,
  unsupportedVersion: -32022,
} as const

/** How long a client may keep an answer (ms), and whether other users may share it. */
const DISCOVER_TTL_MS = 5 * 60 * 1000
const TOOLS_TTL_MS = 5 * 60 * 1000

export interface McpToolDescriptor {
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
  annotations: { title: string; readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean }
}

/** What a tool call amounts to: the text the model reads, and whether it is a failure it can act on. */
export interface ToolOutcome {
  text: string
  isError: boolean
}

export interface McpHandlers {
  /** The server instructions: the short form of the integration prompt (prompt.ts buildMcpInstructions). */
  instructions(): Promise<string>
  tools(): McpToolDescriptor[]
  /** null = there is no tool with that name. */
  callTool(name: string, args: Record<string, unknown>): Promise<ToolOutcome | null>
}

/** The request headers the protocol mirrors body fields into; null = the header is absent. */
export interface McpHeaders {
  protocolVersion: string | null
  method: string | null
  name: string | null
}

/** `body: null` = an empty response body (202 for a notification). */
export interface McpReply {
  status: 200 | 202 | 400 | 404
  body: Record<string, unknown> | null
}

type Id = string | number

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function failure(status: McpReply['status'], id: Id | null, code: number, message: string, data?: unknown): McpReply {
  return { status, body: { jsonrpc: '2.0', ...(id === null ? {} : { id }), error: { code, message, ...(data === undefined ? {} : { data }) } } }
}

function success(id: Id, result: Record<string, unknown>): McpReply {
  return { status: 200, body: { jsonrpc: '2.0', id, result } }
}

/** `Mcp-Name` may carry `=?base64?…?=` for a value that is not plain ASCII. */
function decodeHeaderValue(value: string): string {
  const m = /^=\?base64\?(.*)\?=$/.exec(value)
  if (!m) return value
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(m[1]!), (ch) => ch.charCodeAt(0)))
  } catch {
    return value
  }
}

function unsupported(id: Id, requested: string): McpReply {
  return failure(400, id, RPC.unsupportedVersion, 'Unsupported protocol version', { supported: SUPPORTED_VERSIONS, requested })
}

async function callTool(id: Id, params: Record<string, unknown>, h: McpHandlers, modern: boolean): Promise<McpReply> {
  if (typeof params.name !== 'string' || params.name.length === 0) return failure(200, id, RPC.invalidParams, 'tools/call needs params.name')
  const args = params.arguments === undefined || params.arguments === null ? {} : params.arguments
  if (!isObject(args)) return failure(200, id, RPC.invalidParams, 'params.arguments must be an object')
  const outcome = await h.callTool(params.name, args)
  if (!outcome) return failure(200, id, RPC.invalidParams, `Unknown tool: ${params.name}`)
  return success(id, { ...(modern ? { resultType: 'complete' } : {}), content: [{ type: 'text', text: outcome.text }], isError: outcome.isError })
}

async function modernRequest(id: Id, method: string, params: Record<string, unknown>, metaVersion: unknown, headers: McpHeaders, h: McpHandlers): Promise<McpReply> {
  if (typeof metaVersion !== 'string') return failure(400, id, RPC.invalidParams, `Missing required _meta field ${META_VERSION}`)
  if (headers.protocolVersion !== null && headers.protocolVersion !== metaVersion) {
    return failure(400, id, RPC.headerMismatch, `Header mismatch: MCP-Protocol-Version header value '${headers.protocolVersion}' does not match body value '${metaVersion}'`)
  }
  if (metaVersion !== MODERN_VERSION) return unsupported(id, metaVersion)
  if (headers.method !== null && headers.method !== method) {
    return failure(400, id, RPC.headerMismatch, `Header mismatch: Mcp-Method header value '${headers.method}' does not match body value '${method}'`)
  }
  if (method === 'tools/call' && headers.name !== null && decodeHeaderValue(headers.name) !== params.name) {
    return failure(400, id, RPC.headerMismatch, `Header mismatch: Mcp-Name header value '${headers.name}' does not match body value '${String(params.name)}'`)
  }
  const meta = { [META_SERVER_INFO]: SERVER_INFO }
  switch (method) {
    case 'server/discover':
      return success(id, {
        resultType: 'complete',
        supportedVersions: SUPPORTED_VERSIONS,
        capabilities: { tools: {} },
        instructions: await h.instructions(),
        // The instructions name the caller's own space, so the answer is theirs alone.
        ttlMs: DISCOVER_TTL_MS,
        cacheScope: 'private',
        _meta: meta,
      })
    case 'tools/list':
      return success(id, { resultType: 'complete', tools: h.tools(), ttlMs: TOOLS_TTL_MS, cacheScope: 'public', _meta: meta })
    case 'tools/call':
      return callTool(id, params, h, true)
    default:
      return failure(404, id, RPC.methodNotFound, `Method not found: ${method}`)
  }
}

async function legacyRequest(id: Id, method: string, params: Record<string, unknown>, headers: McpHeaders, h: McpHandlers): Promise<McpReply> {
  if (headers.protocolVersion !== null && !SUPPORTED_VERSIONS.includes(headers.protocolVersion)) return unsupported(id, headers.protocolVersion)
  switch (method) {
    case 'initialize': {
      // The version the client asked for when this server speaks it, else the newest legacy one.
      const requested = params.protocolVersion
      const version = (LEGACY_VERSIONS as readonly unknown[]).includes(requested) ? (requested as string) : LEGACY_VERSIONS[0]
      return success(id, { protocolVersion: version, capabilities: { tools: {} }, serverInfo: SERVER_INFO, instructions: await h.instructions() })
    }
    case 'ping':
      return success(id, {})
    case 'tools/list':
      return success(id, { tools: h.tools() })
    case 'tools/call':
      return callTool(id, params, h, false)
    default:
      return failure(200, id, RPC.methodNotFound, `Method not found: ${method}`)
  }
}

/**
 * One POST body → one reply. `raw` is the request body as text (parsed here so a broken body gets
 * the JSON-RPC parse error, not a framework error).
 */
export async function handleMcpMessage(raw: string, headers: McpHeaders, h: McpHandlers): Promise<McpReply> {
  let msg: unknown
  try {
    msg = JSON.parse(raw)
  } catch {
    return failure(400, null, RPC.parseError, 'Parse error: the body is not JSON')
  }
  if (Array.isArray(msg)) return failure(400, null, RPC.invalidRequest, 'Batches are not supported: send one JSON-RPC message per POST')
  if (!isObject(msg) || msg.jsonrpc !== '2.0') return failure(400, null, RPC.invalidRequest, 'Invalid request: expected a JSON-RPC 2.0 message')

  const hasId = msg.id !== undefined
  if (typeof msg.method !== 'string') {
    // A response to a server request (legacy clients may send one). This server never asks anything.
    return hasId && ('result' in msg || 'error' in msg) ? { status: 202, body: null } : failure(400, null, RPC.invalidRequest, 'Invalid request: no method')
  }
  // A notification (notifications/initialized, notifications/cancelled …): accepted, nothing to answer.
  if (!hasId) return { status: 202, body: null }
  if (typeof msg.id !== 'string' && typeof msg.id !== 'number') return failure(400, null, RPC.invalidRequest, 'Invalid request: id must be a string or a number')
  const id = msg.id
  if (msg.params !== undefined && !isObject(msg.params)) return failure(200, id, RPC.invalidParams, 'params must be an object')
  const params = (msg.params ?? {}) as Record<string, unknown>
  const metaVersion = isObject(params._meta) ? params._meta[META_VERSION] : undefined

  const modern = msg.method === 'server/discover'
    || (msg.method !== 'initialize' && (metaVersion !== undefined || headers.protocolVersion === MODERN_VERSION))
  return modern
    ? modernRequest(id, msg.method, params, metaVersion, headers, h)
    : legacyRequest(id, msg.method, params, headers, h)
}
