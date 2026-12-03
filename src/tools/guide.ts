import { z } from 'zod'
import { READ_ONLY, type ToolDef } from './types.js'
import { PRICES } from '../prices.js'
import { formatMoney } from '../prices.js'

// Code an agent can drop into the user's app. Purely local: no API call, so it
// works before an API key is configured. Keep in sync with
// https://www.importly.io/docs/webhooks and /docs/endpoints/*.

export type GuideLanguage = 'node' | 'nextjs' | 'python' | 'curl'
export type GuideUseCase = 'import' | 'transcribe' | 'metadata'

const LANGUAGES: GuideLanguage[] = ['node', 'nextjs', 'python', 'curl']
const USE_CASES: GuideUseCase[] = ['import', 'transcribe', 'metadata']

const API = 'https://api.importly.io'
const DOCS = 'https://www.importly.io'

const USE_CASE_INFO: Record<GuideUseCase, { summary: string, resultFields: string, webhookFields: string, keyField: string }> = {
  import: {
    summary: `Download media from a URL to Importly-hosted storage (or the user's S3 bucket) and get a direct link. For audio only, send \`includeVideo: false\`; \`audioFormat\` picks the file (\`mp3\` by default, \`original\` for the source audio as it is, or \`m4a\`, \`opus\`, \`wav\`, \`flac\`). \`includeTranscript: true\` adds a transcript to the same job: with \`transcriptMode\` \`auto\` (the default) it uses the media's captions (${formatMoney(PRICES.captionTranscript)}), else AI speech-to-text (${formatMoney(PRICES.houseTranscriptionPerMinute)}/min, billed per started minute); \`captions\` never runs speech-to-text and skips the transcript, at no charge, when there are none; \`transcriptSpeakerLabels: true\` labels who is speaking and always uses speech-to-text. \`maxCostDollars\` caps the download plus the transcript.`,
    resultFields: '`result.mediaUrl` (direct link), `result.mimeType`, `result.title`, `result.duration`, `result.fileSizeBytes`, `result.totalCostInDollars` (download plus transcript), and with `includeTranscript` `result.transcript` (`status`: `completed` with `text` and `data.segments`, `skipped` with a `reason`, or `running`: poll again)',
    webhookFields: '`data.mediaUrl`, `data.mimeType`, `data.title`, `data.duration`, `data.fileSizeBytes`, `data.totalCostInDollars`, and with `includeTranscript` `data.transcript` (`status`: `completed` with `text` and `data.segments`, `skipped` with a `reason`, or `running`: poll GET /import/status)',
    keyField: 'data.mediaUrl'
  },
  transcribe: {
    summary: `Transcribe a media URL. The code sends \`mode: "auto"\`, the default: it uses the media's own captions when available (${formatMoney(PRICES.captionTranscript)}) and AI speech-to-text when it has none (${formatMoney(PRICES.houseTranscriptionPerMinute)}/min, billed per started minute, ${formatMoney(PRICES.minimumTranscription)} minimum). \`mode: "captions"\` never runs speech-to-text; \`mode: "ai"\` always does. Add \`maxCostDollars\` to cap the whole charge, captions included (at least ${formatMoney(PRICES.captionTranscript)}, or ${formatMoney(PRICES.minimumTranscription)} with \`mode: "ai"\` or speaker labels), e.g. on long media. For who said what, send \`speakerLabels: true\`: every segment gets a \`speaker\` ("A", "B", ...), always from speech-to-text, and \`speakersExpected\` only when the number of speakers is known (at most that many speakers; a higher count doesn't add speakers, a lower one merges people).`,
    resultFields: '`result.text` (full transcript), `result.data.segments` (timestamped), `result.language`',
    webhookFields: '`data.text`, `data.data.segments`, `data.language`',
    keyField: 'data.text'
  },
  metadata: {
    summary: 'Get full metadata for a media URL (title, duration, uploader, thumbnails, view counts, download options and their cost) without downloading.',
    resultFields: '`result.title`, `result.duration`, `result.uploader`, `result.thumbnail`, `result.downloadOptions` (each `videoQuality`/`audioQuality` with `estimatedBytes` and `estimatedCost`)',
    webhookFields: '`data.title`, `data.duration`, `data.uploader`, `data.thumbnail` (raw source fields, snake_case), `data.downloadOptions`',
    keyField: 'data.title'
  }
}

const USE_CASE_TOOL: Record<GuideUseCase, string> = {
  import: 'import_media',
  transcribe: 'transcribe_media',
  metadata: 'get_metadata'
}

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)

// Transcribe requests ask for captions with an AI fallback (#57), the
// default since #1218; sent anyway so the request reads the same in the app
const jsBodyExtra = (useCase: GuideUseCase) => useCase === 'transcribe' ? ", mode: 'auto'" : ''
const jsonBodyExtra = (useCase: GuideUseCase) => useCase === 'transcribe' ? ', "mode": "auto"' : ''

const nodeClient = (useCase: GuideUseCase) => `// lib/importly.js (server-side only: never import this into browser code)
const IMPORTLY_API = '${API}'
const headers = {
  Authorization: \`Bearer \${process.env.IMPORTLY_API_KEY}\`,
  'Content-Type': 'application/json',
}

async function importlyRequest(path, init = {}) {
  const res = await fetch(\`\${IMPORTLY_API}\${path}\`, { ...init, headers })
  const body = await res.json()
  if (!res.ok || !body.success) {
    const error = new Error(\`Importly \${res.status}: \${body.error ?? 'request failed'}\`)
    error.code = body.code
    // Worth sending again shortly: a rate limit, a server error, or a 402 while the
    // account's running imports hold credit (heldDollars), which comes back when they finish
    error.retryable = res.status === 429 || res.status >= 500 || (res.status === 402 && body.heldDollars > 0)
    throw error
  }
  return body.data
}

// Start a job. Importly POSTs to webhookUrl when it finishes (success: false if it failed), retrying for ~21h until you answer 2xx.
export async function start${capitalize(useCase)}(url) {
  const data = await importlyRequest('/${useCase}', {
    method: 'POST',
    body: JSON.stringify({ url${jsBodyExtra(useCase)}, webhookUrl: process.env.IMPORTLY_WEBHOOK_URL }),
  })
  return data.jobId
}

// Poll instead of (or as a fallback to) the webhook, e.g. for jobs still pending after your endpoint was down.
export async function get${capitalize(useCase)}Status(jobId) {
  // => { status: 'queued' | 'running' | 'completed' | 'failed', result?, code?, message?, retryable?, retryAfterSeconds? }
  // A failed job with retryable: true can succeed if you start it again after retryAfterSeconds
  return importlyRequest(\`/${useCase}/status?id=\${encodeURIComponent(jobId)}\`)
}`


// Every delivery is signed (Importly-Signature): handlers verify it from the
// raw body with IMPORTLY_WEBHOOK_SECRET before trusting it (#630). Same
// algorithm as https://www.importly.io/docs/webhooks#verify-signatures.
const nodeWebhook = (useCase: GuideUseCase) => `// Express webhook handler. Importly signs every delivery; reject any request that doesn't verify.
import crypto from 'node:crypto'

function verifyImportlySignature(header, rawBody, secret, toleranceSeconds = 300) {
  if (!header || !secret) return false
  const parts = header.split(',').map((part) => part.trim().split('='))
  const timestamp = Number(parts.find(([key]) => key === 't')?.[1])
  const signatures = parts.filter(([key]) => key === 'v1').map(([, value]) => value)
  if (!Number.isInteger(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > toleranceSeconds) return false
  const expected = crypto.createHmac('sha256', secret).update(\`\${timestamp}.\${rawBody}\`).digest('hex')
  return signatures.some((signature) =>
    signature.length === expected.length && crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected)))
}

// express.raw, not express.json: the signature covers the exact bytes Importly sent
app.post('/webhooks/importly', express.raw({ type: 'application/json' }), async (req, res) => {
  const rawBody = req.body.toString('utf8')
  if (!verifyImportlySignature(req.get('Importly-Signature'), rawBody, process.env.IMPORTLY_WEBHOOK_SECRET)) {
    return res.sendStatus(400)
  }
  const { success, data } = JSON.parse(rawBody) // result fields are flattened into data (not nested under result)
  // req.get('Importly-Webhook-Id') is the same on every retry of this outcome: skip it if already handled
  if (data.type === '${useCase}') {
    if (success) {
      // look up your record by data.jobId and save ${USE_CASE_INFO[useCase].keyField}
    } else if (data.retryable) {
      // a passing failure (rate limit, a busy source, credit your running imports hold):
      // keep the record pending and send the same request again in data.retryAfterSeconds
      // (or 60) seconds from your job queue or a scheduled task, with a cap on attempts
    } else {
      // the job failed for good: mark the record failed with data.code and data.message
    }
  }
  res.sendStatus(200)
})`

const nextjsCode = (useCase: GuideUseCase) => `// app/api/${useCase}/route.ts: starts a job (server-side only; never expose the key to the browser)
export async function POST(request: Request) {
  const { url } = await request.json()
  const res = await fetch('${API}/${useCase}', {
    method: 'POST',
    headers: {
      Authorization: \`Bearer \${process.env.IMPORTLY_API_KEY}\`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ url${jsBodyExtra(useCase)}, webhookUrl: \`\${process.env.APP_URL}/api/webhooks/importly\` }),
  })
  const body = await res.json()
  if (!res.ok || !body.success) {
    // 429, 5xx, or a 402 while your running imports hold credit (body.heldDollars): retry shortly
    const retryable = res.status === 429 || res.status >= 500 || (res.status === 402 && body.heldDollars > 0)
    return Response.json({ error: body.error ?? 'Importly request failed', code: body.code, retryable }, { status: res.status })
  }
  // store body.data.jobId against your record, then wait for the webhook
  return Response.json({ jobId: body.data.jobId })
}

// app/api/webhooks/importly/route.ts: receives the result. Importly signs every
// delivery; reject any request that doesn't verify.
import crypto from 'node:crypto'

function verifyImportlySignature(header: string | null, rawBody: string, secret: string | undefined, toleranceSeconds = 300) {
  if (!header || !secret) return false
  const parts = header.split(',').map((part) => part.trim().split('='))
  const timestamp = Number(parts.find(([key]) => key === 't')?.[1])
  const signatures = parts.filter(([key]) => key === 'v1').map(([, value]) => value)
  if (!Number.isInteger(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > toleranceSeconds) return false
  const expected = crypto.createHmac('sha256', secret).update(\`\${timestamp}.\${rawBody}\`).digest('hex')
  return signatures.some((signature) =>
    signature.length === expected.length && crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected)))
}

export async function POST(request: Request) {
  // request.text(), not request.json(): the signature covers the exact bytes Importly sent
  const rawBody = await request.text()
  if (!verifyImportlySignature(request.headers.get('Importly-Signature'), rawBody, process.env.IMPORTLY_WEBHOOK_SECRET)) {
    return new Response(null, { status: 400 })
  }
  const { success, data } = JSON.parse(rawBody) // result fields are flattened into data
  // request.headers.get('Importly-Webhook-Id') is the same on every retry of this outcome: skip it if already handled
  if (data.type === '${useCase}') {
    if (success) {
      // look up your record by data.jobId and save the result
    } else if (data.retryable) {
      // a passing failure (rate limit, a busy source, credit your running imports hold):
      // keep the record pending and send the same request again in data.retryAfterSeconds
      // (or 60) seconds from your job queue or a scheduled task, with a cap on attempts
    } else {
      // the job failed for good: mark the record failed with data.code and data.message
    }
  }
  return new Response(null, { status: 200 })
}

// Polling fallback (deliveries are retried for ~21h; poll jobs still pending after that):
// GET ${API}/${useCase}/status?id=<jobId> with the same Authorization header`

const pythonCode = (useCase: GuideUseCase) => `# importly.py (server-side only)
import hashlib
import hmac
import os
import time

import requests
from flask import abort, request

IMPORTLY_API = "${API}"
HEADERS = {"Authorization": f"Bearer {os.environ['IMPORTLY_API_KEY']}"}


def _data(res):
    body = res.json()
    if not res.ok or not body.get("success"):
        error = RuntimeError(f"Importly {res.status_code}: {body.get('error', 'request failed')}")
        error.code = body.get("code")
        # Worth sending again shortly: a rate limit, a server error, or a 402 while the
        # account's running imports hold credit (heldDollars), which comes back when they finish
        error.retryable = res.status_code == 429 or res.status_code >= 500 or (res.status_code == 402 and (body.get("heldDollars") or 0) > 0)
        raise error
    return body["data"]


def start_${useCase}(url):
    """Start a job. Importly POSTs to webhookUrl when it finishes (success: false if it failed), retrying for ~21h until you answer 2xx."""
    res = requests.post(
        f"{IMPORTLY_API}/${useCase}",
        headers=HEADERS,
        json={"url": url${jsonBodyExtra(useCase)}, "webhookUrl": os.environ.get("IMPORTLY_WEBHOOK_URL")},
        timeout=30,
    )
    return _data(res)["jobId"]


def get_${useCase}_status(job_id):
    """Poll instead of (or as a fallback to) the webhook, e.g. for jobs still pending after your endpoint was down."""
    res = requests.get(f"{IMPORTLY_API}/${useCase}/status?id={job_id}", headers=HEADERS, timeout=30)
    # {"status": "queued" | "running" | "completed" | "failed", "result": ..., "code", "message", "retryable", "retryAfterSeconds"}
    # A failed job with retryable True can succeed if you start it again after retryAfterSeconds
    return _data(res)


# Flask webhook handler. Importly signs every delivery; reject any request that doesn't verify.
def verify_importly_signature(header, raw_body, secret, tolerance_seconds=300):
    if not header or not secret:
        return False
    timestamp, signatures = None, []
    for part in header.split(","):
        key, _, value = part.strip().partition("=")
        if key == "t" and value.isdigit():
            timestamp = int(value)
        elif key == "v1":
            signatures.append(value)
    if timestamp is None or abs(time.time() - timestamp) > tolerance_seconds:
        return False
    expected = hmac.new(secret.encode(), f"{timestamp}.".encode() + raw_body, hashlib.sha256).hexdigest()
    return any(hmac.compare_digest(signature, expected) for signature in signatures)


@app.post("/webhooks/importly")
def importly_webhook():
    # get_data() is the raw body: the signature covers the exact bytes Importly sent
    raw_body = request.get_data()
    if not verify_importly_signature(request.headers.get("Importly-Signature"), raw_body, os.environ.get("IMPORTLY_WEBHOOK_SECRET")):
        abort(400)
    body = request.get_json()
    # request.headers["Importly-Webhook-Id"] is the same on every retry of this outcome: skip it if already handled
    data = body["data"]  # result fields are flattened into data
    if data["type"] == "${useCase}":
        if body["success"]:
            pass  # look up your record by data["jobId"] and save the result
        elif data.get("retryable"):
            # a passing failure (rate limit, a busy source, credit your running imports hold):
            # keep the record pending and send the same request again in data.get("retryAfterSeconds") or 60
            # seconds from your job queue or a scheduled task, with a cap on attempts
            pass
        else:
            pass  # the job failed for good: mark the record failed with data["code"] and data["message"]
    return "", 200`

const curlCode = (useCase: GuideUseCase) => `# Start a job (export IMPORTLY_API_KEY first; keep it out of source control)
curl -X POST ${API}/${useCase} \\
  -H "Authorization: Bearer $IMPORTLY_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "https://www.youtube.com/watch?v=jNQXAC9IVRw"${jsonBodyExtra(useCase)}, "webhookUrl": "https://example.com/webhooks/importly"}'
# => {"success": true, "data": {"jobId": "...", "status": "queued"}}

# Poll for the result
curl "${API}/${useCase}/status?id=JOB_ID" \\
  -H "Authorization: Bearer $IMPORTLY_API_KEY"`

const CODE: Record<GuideLanguage, { fence: string, build: (useCase: GuideUseCase) => string }> = {
  node: { fence: 'javascript', build: (useCase) => `${nodeClient(useCase)}\n\n${nodeWebhook(useCase)}` },
  nextjs: { fence: 'typescript', build: nextjsCode },
  python: { fence: 'python', build: pythonCode },
  curl: { fence: 'bash', build: curlCode }
}

export function buildIntegrationGuide(language: GuideLanguage, useCase: GuideUseCase): string {
  const info = USE_CASE_INFO[useCase]
  const code = CODE[language]
  // The curl code has no webhook handler of its own (#1289)
  const secretUse = language === 'curl'
    ? `Your webhook handler uses it to reject requests Importly didn't send, as shown at ${DOCS}/docs/webhooks#verify-signatures.`
    : 'The webhook handler below uses it to reject requests Importly didn\'t send.'

  return `# Add Importly ${useCase} to this app (${language})

${info.summary}

## 1. API key
Put the key in the server environment, e.g. \`.env\`:

\`\`\`
IMPORTLY_API_KEY=your_key
IMPORTLY_WEBHOOK_SECRET=whsec_your_secret
\`\`\`

Use the same key as this MCP server (the user creates it at https://www.importly.io/dashboard/api-key; the full key is shown only once, so if it wasn't saved they regenerate it there). Read it server-side only: never hardcode it, commit it, or send it to the browser.

\`IMPORTLY_WEBHOOK_SECRET\` is the webhook signing secret from the same page (**Webhook signing secret**, then **Reveal**). ${secretUse} Treat it like the API key.

## 2. Code
\`\`\`${code.fence}
${code.build(useCase)}
\`\`\`

## 3. How results arrive
- Jobs are async. \`POST ${API}/${useCase}\` returns \`data.jobId\` immediately.
- **Webhook** (recommended): pass \`webhookUrl\`; Importly POSTs to it when the job finishes. On success, \`success\` is \`true\` and the result fields are flattened into \`data\`: ${info.webhookFields}. A job that fails sends a webhook too, with \`success: false\` and \`data.code\` and \`data.message\`, so check \`success\` first. Don't treat every failure as final: \`data.retryable: true\` means the same request can succeed if you send it again after \`data.retryAfterSeconds\` (or a backoff when it's absent), e.g. a rate limit, a busy source, or credit the account's running imports hold. Answer with a 2xx within 10 seconds: a timeout, 408, 429 or 5xx is retried for about 21 hours with the same \`Importly-Webhook-Id\`, so make the handler idempotent. Keep a polling fallback for jobs still pending after that.
- **Signed deliveries**: every webhook has an \`Importly-Signature\` header (\`t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">\`, keyed with \`IMPORTLY_WEBHOOK_SECRET\`). Verify it against the raw body, not re-serialized JSON, reject \`t\` more than 300 seconds old, and accept if any \`v1\` matches (there are two for 24 hours after the secret is rotated). \`Importly-Webhook-Id\` is stable per job outcome; dedupe on it.
- **Polling**: \`GET ${API}/${useCase}/status?id=<jobId>\` until \`status\` is \`completed\` or \`failed\`. Completed jobs include ${info.resultFields}. Poll every few seconds (limit: 3,600 status requests per hour per key).

## 4. Test it
Before wiring up the UI, run the matching MCP tool (\`${USE_CASE_TOOL[useCase]}\`) on a real link the app will see. It runs the same job as \`POST ${API}/${useCase}\`, at the same price, so its result shows what the app will get back for that link.${useCase === 'import' ? ` One difference: when the balance doesn't cover the requested \`videoQuality\`, \`import_media\` downloads at a quality that fits, while \`POST ${API}/import\` fails with \`INSUFFICIENT_BALANCE\` unless the request sets \`fitQualityToBalance: true\`.` : ''}

## 5. Errors
- 400: invalid URL or parameters
- 401: missing or invalid API key
- 402: insufficient credits (top up at https://www.importly.io/dashboard). With \`heldDollars\`, the account's running imports hold that much credit and give back what they don't use when they finish: retry in about a minute; topping up isn't needed
- 429: rate limited; back off and retry
- A failed job (\`status: "failed"\` or a \`success: false\` webhook) has \`retryable\`: when it's \`true\` (e.g. \`INSUFFICIENT_BALANCE\` with \`heldDollars\`, \`RATE_LIMITED\`, \`SOURCE_THROTTLED\`), start the job again after \`retryAfterSeconds\`; when it's \`false\`, sending the same request again won't help

## Docs
- Endpoint reference: ${DOCS}/docs/endpoints/${useCase}.md
- Webhooks: ${DOCS}/docs/webhooks.md
- Everything in one file: ${DOCS}/llms-full.txt
`
}

export const guideTools: ToolDef[] = [
  {
    name: 'get_integration_guide',
    title: 'Get app integration code',
    annotations: READ_ONLY,
    description:
      'Get working code that builds Importly into the user\'s own app (Node, Next.js, Python, or cURL): API key setup, ' +
      'starting a job from the backend, receiving the result by webhook or polling, and error handling. ' +
      'Call this first whenever the user is building or changing an app that takes video or audio links and needs the file, a transcript, or metadata. ' +
      'The app reads the same API key from its server environment. Does not call the API or use credits.',
    inputSchema: {
      language: z.enum(LANGUAGES as [GuideLanguage, ...GuideLanguage[]]).optional().describe('Language/framework of the user\'s app (default node)'),
      useCase: z.enum(USE_CASES as [GuideUseCase, ...GuideUseCase[]]).optional().describe('What the app needs: import (download), transcribe, or metadata (default import)')
    },
    handler: async (args) => {
      const language = (args.language as GuideLanguage | undefined) ?? 'node'
      const useCase = (args.useCase as GuideUseCase | undefined) ?? 'import'
      return buildIntegrationGuide(language, useCase)
    }
  }
]
