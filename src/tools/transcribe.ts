import { z } from 'zod'
import { statusText } from './import.js'
import { READ_ONLY, PAID_JOB, transcriptModeField, speakersExpectedField, type ToolDef } from './types.js'
import { PRICES } from '../prices.js'
import { formatMoney } from '../prices.js'

const CAPTIONS_PRICE = formatMoney(PRICES.captionTranscript)
const AI_PRICE = `${formatMoney(PRICES.houseTranscriptionPerMinute)}/min`
const MIN_PRICE = formatMoney(PRICES.minimumTranscription)
/** How long one tool call waits for the transcript before handing back a jobId */
const MCP_WAIT_SECONDS = 30

type TranscriptionStatus = {
  jobId?: string
  status?: string
  message?: string
  code?: string
  quote?: { estimatedCostDollars?: number }
}

const format = (data: unknown) => JSON.stringify(data, null, 2)

/**
 * The wait ran out first. The REST reply's message tells a REST caller what to
 * poll; an agent gets the check tool instead, once (#1240). A captions-only
 * job never runs speech-to-text, so it isn't told to expect minutes of it (#1252).
 */
export const unfinishedText = ({ message: _restMessage, ...data }: TranscriptionStatus, mode?: unknown) => {
  const state = data.status === 'running' ? 'still running' : 'queued and hasn\'t started yet'
  const expect = mode === 'captions'
    ? 'Fetching captions can take up to a minute on some sources.'
    : 'Speech-to-text on long media can take a few minutes.'
  return `${format(data)}\n\nThe transcript isn't ready after ${MCP_WAIT_SECONDS} seconds: the job is ${state}. ` +
    `Next step: poll check_transcription with jobId "${data.jobId}" every ~5 seconds. ${expect}`
}

/**
 * check_transcription's text. A captions-only request on media with none gets
 * the retry spelled out; the code keeps its old name (#1240).
 */
export const transcriptionStatusText = (data: TranscriptionStatus) => {
  const text = statusText('check_transcription', data)
  if (data.status !== 'failed' || data.code !== 'TRANSCRIPTION_PROVIDER_REQUIRED') return text
  const cost = typeof data.quote?.estimatedCostDollars === 'number' ? ` (about ${formatMoney(data.quote.estimatedCostDollars)})` : ''
  // Speech-to-text turns down a language it doesn't take (#1252), and doesn't translate
  // when the language asked for isn't the spoken one (#1289): the retry leaves it out
  const retry = data.message?.includes("Speech-to-text doesn't take") || data.message?.includes("doesn't translate")
    ? `without language (the spoken language is detected) and with mode "ai"${cost}`
    : `with mode "auto" or "ai"${cost}`
  return `${text}\n\nThe media has no captions, so nothing was charged. To transcribe it anyway, call transcribe_media again ${retry}; set maxCostDollars to cap the charge.`
}

export const transcribeTools: ToolDef[] = [
  {
    name: 'transcribe_media',
    title: 'Transcribe media from a URL',
    annotations: PAID_JOB,
    description:
      'Transcribe the audio of any video/audio URL (YouTube, TikTok, podcasts, and 1000+ sites) to text with timestamped segments. ' +
      `Waits up to ${MCP_WAIT_SECONDS} seconds for the transcript. Captions often arrive within that, but speech-to-text on longer media, a slow source, or the key's other transcriptions can take longer; then it returns a jobId to poll with check_transcription. ` +
      `By default (mode "auto") it uses the media's own captions when it has them (${CAPTIONS_PRICE}) and AI speech-to-text when it has none (${AI_PRICE}, billed per started minute, ${MIN_PRICE} minimum). ` +
      `Set maxCostDollars to cap the whole charge, captions included (at least ${CAPTIONS_PRICE}, or ${MIN_PRICE} with mode "ai" or speakerLabels); mode "captions" never runs speech-to-text. ` +
      'Set speakerLabels for who said what (podcasts, interviews): each segment gets a speaker ("A", "B", ...); it always uses AI speech-to-text, at the same price. ' +
      'Runs the same job as POST /transcribe with wait in the REST API (mode "auto" there too by default); to build transcription into the user\'s app, call get_integration_guide.',
    inputSchema: {
      url: z.string().describe('Media page URL, e.g. https://www.youtube.com/watch?v=...'),
      language: z.string().optional().describe('Spoken language code, e.g. "es". Picks the caption track and the speech-to-text language; leave it out to use the video\'s own language and detect the spoken one'),
      mode: transcriptModeField('mode').optional().describe(
        `auto (default): captions (${CAPTIONS_PRICE}), else AI speech-to-text (${AI_PRICE}). captions: captions only, never speech-to-text; media with none fails with a speech-to-text quote, at no charge. ai: always AI speech-to-text`
      ),
      speakerLabels: z.boolean().optional().describe(
        `Label who is speaking: each segment gets a speaker ("A", "B", ...). Always AI speech-to-text (${AI_PRICE}); not with mode "captions"`
      ),
      speakersExpected: speakersExpectedField('speakersExpected').optional().describe('With speakerLabels: the most people who speak. The transcript has at most this many speakers; a count higher than the real number of voices adds none, a lower one merges people, possibly the main ones, so leave it out when unsure'),
      maxCostDollars: z.number().min(0.003).optional().describe('Caps the whole charge in dollars, captions included: at least 0.003 (0.01 with mode "ai" or speakerLabels). If the estimate is higher, the job fails with MAX_COST_EXCEEDED and a quote, and nothing is charged')
    },
    // Removed and misplaced fields reach REST and get its 400 (#1238)
    forwardsUnlistedFields: true,
    handler: async (args, api) => {
      // provider is out of the schema (#1218), but reaches here (#1238): a
      // call that still sends "importly" alone meant "skip captions" before
      // modes existed. Any other provider goes to REST as sent, for its 400.
      const mode = args.mode ?? (args.provider === 'importly' ? 'ai' : 'auto')
      const data = await api.request('/transcribe', { method: 'POST', body: { ...args, mode, wait: MCP_WAIT_SECONDS } }) as TranscriptionStatus
      if (data.status === 'completed' || data.status === 'failed') return transcriptionStatusText(data)
      return unfinishedText(data, mode)
    }
  },
  {
    name: 'check_transcription',
    title: 'Check a transcription job',
    annotations: READ_ONLY,
    description:
      'Check the status of a transcribe_media job. Returns the transcript text and timestamped segments once completed.',
    inputSchema: {
      jobId: z.string().describe('Job id returned by transcribe_media')
    },
    handler: async (args, api) => {
      const data = await api.request('/transcribe/status', { query: { id: String(args.jobId) } }) as TranscriptionStatus
      return transcriptionStatusText(data)
    }
  }
]
