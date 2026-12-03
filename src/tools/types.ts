import { z, type ZodRawShape } from 'zod'
import type { ApiClient } from '../client.js'

// Explicit hints are required by the Claude and ChatGPT directories; clients
// use them to decide when to confirm with the user before running a tool.
export interface ToolAnnotations {
  readOnlyHint: boolean
  destructiveHint: boolean
  idempotentHint?: boolean
  openWorldHint: boolean
}

// Free lookups: status checks, balance, the static integration guide
export const READ_ONLY: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }

// Starts a job that spends credits and fetches from the media's own site
export const PAID_JOB: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }

export interface ToolDef {
  name: string
  title: string
  annotations: ToolAnnotations
  description: string
  inputSchema: ZodRawShape
  /**
   * Hand fields the schema doesn't list to the handler instead of dropping
   * them (#1238): the media tools forward their arguments to REST, so a
   * removed or misplaced field gets the same 400 there, not a silent drop
   */
  forwardsUnlistedFields?: true
  handler: (args: Record<string, unknown>, api: ApiClient) => Promise<string>
}

/**
 * The transcript mode and speaker-count fields with REST's wording when a
 * value is turned down (#1273): the schema check runs before the call
 * reaches REST, and zod's own messages ("Invalid option: expected one of…")
 * don't say what to send instead
 */
export const transcriptModeField = (field: 'mode' | 'transcriptMode') =>
  z.enum(['auto', 'captions', 'ai'], { error: `${field} must be auto, captions or ai. For speech-to-text, send ${field}: "ai"` })

export const speakersExpectedField = (field: 'speakersExpected' | 'transcriptSpeakersExpected') => {
  const error = `${field} must be a whole number from 1 to 50`
  return z.number({ error }).int({ error }).min(1, { error }).max(50, { error })
}
