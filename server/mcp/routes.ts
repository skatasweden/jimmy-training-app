/**
 * /api/v1/mcp — Claude (or any MCP client) as a connector to the account (spec 2026-11-23 §4.7).
 *
 *   POST /api/v1/mcp          Authorization: Bearer fs_live_…   (Claude Code, the Messages API, scripts)
 *   POST /api/v1/mcp/<key>    the key in the URL                (Claude's custom-connector dialog,
 *                                                                which takes a URL and no header)
 *
 * Streamable HTTP, stateless, tools only: one JSON-RPC message per POST, one JSON object back; no
 * session id, no SSE stream (GET and DELETE answer 405). The protocol is server/mcp/protocol.ts.
 *
 * The auth middleware has already verified the key when a request gets here (the same check as
 * every /api/v1 route; a JWT or the local service bearer is refused — the key is the credential).
 * A tool call is turned into the /api/v1 request it stands for and sent through THE Worker app
 * in-process with the caller's key — so it passes the auth middleware again as that request
 * (scopes), the idempotency ledger, the audit row and the engines. Nothing is decided here.
 */
import { Hono } from 'hono'
import type { Context } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { isV1Path, MCP_PATH, requestCredential } from '../middleware/auth.js'
import { apiError } from '../api-v1/errors.js'
import { IDEMPOTENCY_HEADER } from '../api-v1/idempotency.js'
import { buildMcpInstructions } from '../api-v1/prompt.js'
import { handleMcpMessage, type ToolOutcome } from './protocol.js'
import { describeTools, mcpTools, ToolInputError, type V1Call } from './tools.js'

/**
 * Claude takes about 150 000 characters per tool result; past this the model is told to ask for
 * less. (The whole OpenAPI document is larger than that — which is why the guide lists every
 * endpoint itself, see prompt.ts endpointIndex, and get_api_description reads it in parts.)
 */
export const TOOL_RESULT_MAX_CHARS = 140_000

/** `c.executionCtx` throws outside a Workers fetch handler (some test harnesses). */
function executionCtxOf(c: Context<AppEnv>) {
  try {
    return c.executionCtx
  } catch {
    return undefined
  }
}

function isMcpPath(path: string): boolean {
  return path === MCP_PATH || path.startsWith(`${MCP_PATH}/`)
}

/** A pathname as the router matches it: percent-escapes decoded, case as written. null = it cannot be decoded. */
function routedPath(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname)
  } catch {
    return null
  }
}

/** Set on every request a tool call makes to this Worker; a request carrying it is never handled as MCP again (a tool can never call a tool). */
const SUBREQUEST_HEADER = 'X-Fs-Mcp-Subrequest'

export function createMcpRoutes(deps: AppDeps, root: Hono<AppEnv>): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()

  /** The tool call as a request to this same Worker, with the caller's key. */
  async function runCall(c: Context<AppEnv>, token: string, call: V1Call): Promise<ToolOutcome> {
    const url = new URL(`/api/v1${call.path}`, c.req.url)
    // Still a /api/v1 request after the URL is normalised ("/../user" is not), and never this endpoint
    // again. The router decodes percent-escapes before it matches ("/%6Dcp" is "/mcp" to it), so the
    // check reads the path the way the router will; a path that does not decode is refused.
    const routed = routedPath(url.pathname)
    if (routed === null || !isV1Path(routed) || isMcpPath(routed)) throw new ToolInputError('path must stay under /api/v1 (and cannot be the MCP endpoint itself)')
    for (const [k, v] of Object.entries(call.query)) url.searchParams.set(k, v)
    const headers: Record<string, string> = { Authorization: `Bearer ${token}`, [SUBREQUEST_HEADER]: '1' }
    if (call.body !== undefined) headers['Content-Type'] = 'application/json'
    if (call.idempotencyKey) headers[IDEMPOTENCY_HEADER] = call.idempotencyKey
    const res = await root.fetch(
      new Request(url, { method: call.method, headers, body: call.body === undefined ? undefined : JSON.stringify(call.body) }),
      c.env,
      executionCtxOf(c),
    )
    const text = await res.text()
    if (text.length > TOOL_RESULT_MAX_CHARS) {
      return { isError: true, text: `The answer is ${text.length} characters — too large for one tool result. Ask for less: view compact where the tool offers it (search_exercises), a smaller limit with offset, a narrower search, or one object at a time; the API description comes in parts (get_api_description: view index, then one tag or path).` }
    }
    return { isError: res.status >= 400, text: text.length > 0 ? text : `HTTP ${res.status}` }
  }

  const handle = async (c: Context<AppEnv>) => {
    if (c.req.header(SUBREQUEST_HEADER)) return apiError(c, 'forbidden', 'A tool call cannot reach the MCP endpoint')
    const key = c.get('apiKey')
    const credential = requestCredential(c.req.path, c.req.header('Authorization'))
    if (!key || !credential) return apiError(c, 'forbidden', 'The MCP endpoint is authenticated with an API key: Authorization: Bearer fs_live_…, or the key as the last part of the URL')

    const reply = await handleMcpMessage(
      await c.req.text(),
      { protocolVersion: c.req.header('MCP-Protocol-Version') ?? null, method: c.req.header('Mcp-Method') ?? null, name: c.req.header('Mcp-Name') ?? null },
      {
        instructions: async () => {
          const { data: org } = await supabase.from('organizations').select('name').eq('id', key.orgId).maybeSingle()
          return buildMcpInstructions({ orgName: (org as { name: string } | null)?.name ?? null })
        },
        tools: describeTools,
        callTool: async (name, args) => {
          const tool = mcpTools().find((t) => t.name === name)
          if (!tool) return null
          try {
            return await runCall(c, credential.token, tool.toCall(args))
          } catch (err) {
            if (err instanceof ToolInputError) return { isError: true, text: err.message }
            throw err
          }
        },
      },
    )
    return reply.body === null ? c.body(null, reply.status) : c.json(reply.body, reply.status)
  }

  /** No SSE stream to open and no session to end (both eras of the specification say 405). */
  const notAllowed = (c: Context<AppEnv>) => c.json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' })

  // `/:key/` — the same address pasted with a slash at the end (routing is strict about it).
  app.post('/', handle)
  app.post('/:key', handle)
  app.post('/:key/', handle)
  app.all('/', notAllowed)
  app.all('/:key', notAllowed)
  app.all('/:key/', notAllowed)

  return app
}
