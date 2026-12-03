import { VERSION } from './version.js'
import { formatMoney } from './prices.js'

// Same error handling as the hosted server's client (import-dev
// workers/src/mcp/api-client.ts), over HTTPS with the key from the env.

const DEFAULT_BASE_URL = 'https://api.importly.io'

export const SIGNUP_URL = 'https://www.importly.io/?utm_source=mcp&utm_medium=integration&utm_campaign=server'
export const DASHBOARD_URL = 'https://www.importly.io/dashboard?utm_source=mcp&utm_medium=integration&utm_campaign=server'
const BILLING_URL = 'https://www.importly.io/dashboard/billing'

export const MISSING_KEY_MESSAGE =
  'No Importly API key configured. Set the IMPORTLY_API_KEY environment variable in your MCP client config. ' +
  `Get a key at ${SIGNUP_URL} (free to try, no card required).`

export class ImportlyApiError extends Error {}

export type RequestOptions = {
  method?: 'GET' | 'POST'
  body?: Record<string, unknown>
  query?: Record<string, string>
}

export type ApiClient = {
  request: (path: string, options?: RequestOptions) => Promise<unknown>
}

// Name of the MCP client (e.g. "claude-code", "cursor") from the initialize
// handshake. Sent in the User-Agent so Importly can see which agents use it.
let clientName: string | undefined

export function setClientInfo(name: string | undefined) {
  clientName = name
}

const userAgent = () => (clientName ? `importly-mcp/${VERSION} (${clientName})` : `importly-mcp/${VERSION}`)

type ParsedBody = { success?: boolean, data?: unknown, error?: string, documentationUrl?: string, retryAfter?: number, heldDollars?: number }

/**
 * REST's messages name its routes; an agent calls tools. Only a route on
 * its own is a tool: "/import field", "call /import", "POST /transcribe",
 * never a link's path. A status route is its check tool.
 */
export const withToolNames = (message: string): string => message
  .replace(/\/import, \/metadata or \/transcribe/g, 'import_media, get_metadata or transcribe_media')
  .replace(/(?<![\w./-])(?:GET )?\/import\/status(?:\?id=[\w-]*)?/g, 'check_import')
  .replace(/(?<![\w./-])(?:GET )?\/transcribe\/status(?:\?id=[\w-]*)?/g, 'check_transcription')
  .replace(/(?<![\w./-])(?:GET )?\/collection\/status(?:\?id=[\w-]*)?/g, 'check_collection_items')
  .replace(/(?<![\w./-])(?:POST )?\/import(?![\w/-])/g, 'import_media')
  .replace(/(?<![\w./-])(?:POST )?\/transcribe(?![\w/-])/g, 'transcribe_media')
  .replace(/(?<![\w./-])(?:POST )?\/collection(?![\w/-])/g, 'list_collection_items')
  .replace(/poll check_(import|transcription) or set webhookUrl/g, 'poll check_$1')

const rateLimitText = (parsed: ParsedBody) => {
  const reason = parsed.error || 'Too many requests.'
  const wait = typeof parsed.retryAfter === 'number' && parsed.retryAfter > 0 ? ` Retry after ${parsed.retryAfter} seconds.` : ''
  return `Importly rate limit: ${reason.replace(/\.?$/, '.')}${wait}`
}

export async function importlyRequest(path: string, options: RequestOptions = {}): Promise<unknown> {
  const apiKey = process.env.IMPORTLY_API_KEY
  if (!apiKey) throw new ImportlyApiError(MISSING_KEY_MESSAGE)

  const baseUrl = process.env.IMPORTLY_API_URL || DEFAULT_BASE_URL
  const queryString = options.query ? `?${new URLSearchParams(options.query)}` : ''
  const url = `${baseUrl}${path}${queryString}`

  let response: { ok: boolean, status: number, json: () => Promise<unknown> }
  try {
    response = await fetch(url, {
      method: options.method || 'GET',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'User-Agent': userAgent()
      },
      body: options.body ? JSON.stringify(options.body) : undefined
    })
  } catch {
    throw new ImportlyApiError('Importly API unreachable — check your network or retry shortly. Status page: https://www.importly.io')
  }

  let parsed: ParsedBody
  try {
    parsed = await response.json() as ParsedBody
  } catch {
    parsed = {}
  }

  // Every API error links to a page explaining the fix
  const docs = parsed.documentationUrl ? ` How to fix: ${parsed.documentationUrl}` : ''
  if (response.status === 401 || response.status === 403) {
    throw new ImportlyApiError(
      `Importly rejected the API key (HTTP ${response.status}). Check that IMPORTLY_API_KEY is set to a valid key from ${DASHBOARD_URL}.${docs}`
    )
  }
  if (response.status === 402) {
    const reason = (parsed.error || 'balance too low for this job').replace(/\.+$/, '')
    const held = reason.includes(BILLING_URL)
      ? ''
      : typeof parsed.heldDollars === 'number' && parsed.heldDollars > 0
      ? ` ${formatMoney(parsed.heldDollars)} is held by the user's running imports and comes back when they finish: retry in about a minute, or top up at ${DASHBOARD_URL}.`
      : ` Top up at ${DASHBOARD_URL}.`
    throw new ImportlyApiError(`Insufficient Importly credits: ${reason}.${held}${docs}`)
  }
  if (response.status === 429) {
    throw new ImportlyApiError(`${rateLimitText(parsed)}${docs}`)
  }
  if (response.status >= 500) {
    throw new ImportlyApiError(`Importly API error (server side). Retry shortly; if it persists, contact support@importly.io.${docs}`)
  }
  if (!response.ok || parsed.success === false) {
    throw new ImportlyApiError(`${withToolNames(parsed.error || `Importly API request failed (HTTP ${response.status})`)}.${docs}`.replace(/\.\./, '.'))
  }

  return parsed.data
}

export const apiClient: ApiClient = { request: importlyRequest }
