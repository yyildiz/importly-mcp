import { z } from 'zod'
import { READ_ONLY, PAID_JOB, transcriptModeField, speakersExpectedField, type ToolDef } from './types.js'
import { DASHBOARD_URL } from '../client.js'
import { PRICES } from '../prices.js'
import { formatMoney } from '../prices.js'
import { AUDIO_FORMATS } from '../formats.js'

const CAPTIONS_PRICE = formatMoney(PRICES.captionTranscript)
const AI_PRICE = `${formatMoney(PRICES.houseTranscriptionPerMinute)}/min`

const format = (data: unknown) => JSON.stringify(data, null, 2)

export const submitGuidance = (checkTool: string, data: { jobId?: string }) =>
  `${format(data)}\n\nNext step: poll ${checkTool} with jobId "${data.jobId}" every ~5 seconds. Most jobs finish in 10-60 seconds; long videos can take a few minutes.`

export const runningGuidance = (checkTool: string, data: unknown) =>
  `${format(data)}\n\nStill processing — poll ${checkTool} again in ~5 seconds.`

export const statusText = (checkTool: string, data: { status?: string }) => {
  if (data.status === 'completed' || data.status === 'failed') return format(data)
  return runningGuidance(checkTool, data)
}

type ImportStatus = {
  status?: string
  code?: string
  affordableVideoQuality?: string | null
  heldDollars?: number
  result?: { videoQuality?: string; requestedVideoQuality?: string; transcript?: { status?: string; transcribeJobId?: string; reason?: string; availableCaptionLanguages?: string[] } }
}

// What check_import adds below the JSON when the balance decided the quality (#59)
export const importStatusText = (data: ImportStatus) => {
  const text = statusText('check_import', data)
  const downgraded = data.result
  // The file is ready but its transcript is still running (#1237)
  if (data.status === 'completed' && downgraded?.transcript?.status === 'running') {
    const job = downgraded.transcript.transcribeJobId ? ` (or check_transcription with jobId "${downgraded.transcript.transcribeJobId}")` : ''
    return `${text}\n\nThe file is ready; the transcript is still running and is charged only once it's done. Poll check_import again in ~30 seconds${job} to get it.`
  }
  // Skipped (no captions, or it failed): a new import would pay for the download again (#1252)
  if (data.status === 'completed' && downgraded?.transcript?.status === 'skipped') {
    const skipped = `${text}\n\nThe file is ready, but the transcript was skipped (see transcript.reason), at no charge. To get a transcript without downloading again, call transcribe_media on the same URL`
    // No captions in the language asked for, but in others (#1273): those are the cheap way
    const captionLanguages = Array.isArray(downgraded.transcript.availableCaptionLanguages) ? downgraded.transcript.availableCaptionLanguages : []
    if (captionLanguages.length > 0) {
      return `${skipped} with language set to one of its caption languages (${captionLanguages.join(', ')}), e.g. "${captionLanguages[0]}", ` +
        `and mode "auto" or "captions" (${CAPTIONS_PRICE}); or with mode "ai" and language left out, so speech-to-text detects the spoken language (${AI_PRICE}; it doesn't translate).`
    }
    // No captions at all, or the transcript step failed: speech-to-text is the way
    return `${skipped}, with mode "ai" for speech-to-text (${AI_PRICE}).`
  }
  if (data.status === 'completed' && downgraded?.requestedVideoQuality && downgraded.videoQuality) {
    return `${text}\n\nDownloaded at ${downgraded.videoQuality}, not the requested ${downgraded.requestedVideoQuality}: the credit balance didn't cover ${downgraded.requestedVideoQuality}, so the import used the highest quality it did. Add credits at ${DASHBOARD_URL} for higher quality.`
  }
  // Not out of credit: the user's other imports hold part of it for now (#1270)
  if (data.status === 'failed' && data.code === 'INSUFFICIENT_BALANCE' && typeof data.heldDollars === 'number' && data.heldDollars > 0) {
    return `${text}\n\nThe user's other imports still running hold another ${formatMoney(data.heldDollars)} on top of the free balance and give back what they don't use when they finish. Call import_media again in about a minute.`
  }
  if (data.status === 'failed' && data.code === 'INSUFFICIENT_BALANCE') {
    const lower = data.affordableVideoQuality ? `retry with videoQuality "${data.affordableVideoQuality}", or ` : ''
    return `${text}\n\nThe credit balance doesn't cover this import. ${lower ? `To go ahead, ${lower}a` : 'A'}sk the user to add credits at ${DASHBOARD_URL}.`
  }
  return text
}

export const importTools: ToolDef[] = [
  {
    name: 'import_media',
    title: 'Download media from a URL',
    annotations: PAID_JOB,
    description:
      'Download the video/audio at any URL (YouTube, TikTok, X, and 1000+ sites) to hosted storage and get back a direct download link. ' +
      'Async: returns a jobId immediately; poll check_import for the result. ' +
      'With includeVideo false it downloads audio only, in the audioFormat you pick (mp3 by default). ' +
      'Optionally also produce a transcript in the same job with includeTranscript (transcriptMode, transcriptSpeakerLabels and transcriptLanguage shape it, like mode, speakerLabels and language on transcribe_media). ' +
      'If the credit balance doesn\'t cover the requested videoQuality, this tool always downloads at the highest quality the balance covers, and check_import names the quality used (the REST API\'s POST /import fails with INSUFFICIENT_BALANCE instead, unless the request sets its fitQualityToBalance field). ' +
      'Runs the same job as POST /import in the REST API, so it doubles as a test call while building downloads into the user\'s app; ' +
      'for that app code, call get_integration_guide.',
    inputSchema: {
      url: z.string().describe('Media page URL, e.g. https://www.youtube.com/watch?v=...'),
      includeVideo: z.boolean().optional().describe('Include video stream (default true)'),
      includeAudio: z.boolean().optional().describe('Include audio stream (default true)'),
      videoQuality: z.enum(['lowest', '144p', '240p', '360p', '480p', '720p', '1080p', '1440p', '2160p', 'best']).optional().describe('Default 720p. Drops to the highest quality the credit balance covers when it can\'t pay for this one'),
      audioQuality: z.enum(['lowest', 'low', 'medium', 'high', 'best']).optional().describe('Highest source audio bitrate to download; when the import converts to mp3, m4a or opus, also the encoder quality. Default medium'),
      audioFormat: z.enum(AUDIO_FORMATS).optional().describe('Audio only (includeVideo false): the file you get. original: the source audio as it is, never re-encoded (usually m4a or webm; fastest, and about the size of the source audio, which can be bigger or smaller than an mp3). mp3 (default): converted. m4a, opus: the source AAC or Opus audio as it is when the source has it at the audioQuality (YouTube does), converted otherwise; that can be a different source stream, so m4a and opus can cost a little more or less than original (on YouTube, m4a takes the AAC track and opus the Opus track, up to about 20% apart in size either way). wav, flac: lossless and much bigger, at no extra cost'),
      compatibleCodecs: z.boolean().optional().describe('Prefer H.264 video and AAC audio, which play everywhere (Safari, iOS, editors), over smaller AV1/VP9 files at the same resolution. Default false'),
      maxCostDollars: z.number().min(0.01).optional().describe(`Caps the whole charge in dollars, download plus transcript: at least 0.01. With includeTranscript at least 0.013, which only covers a caption transcript: under the default transcriptMode auto, media without captions in the transcript's language (direct file links, most podcasts) gets speech-to-text, which needs 0.02 or more, as do transcriptMode ai and transcriptSpeakerLabels. Over the cap, nothing is downloaded, the job fails with MAX_COST_EXCEEDED and the price, and you're charged ${formatMoney(PRICES.priceCheck)} for the price check`),
      includeTranscript: z.boolean().optional().describe('Also transcribe the audio in the same job'),
      transcriptMode: transcriptModeField('transcriptMode').optional().describe(
        `With includeTranscript: auto (default): the media's captions (${CAPTIONS_PRICE}), else AI speech-to-text (${AI_PRICE}, billed per started minute). captions: captions only, never speech-to-text; with none the import still succeeds and the transcript is skipped, at no charge. ai: always AI speech-to-text`
      ),
      transcriptLanguage: z.string().optional().describe('Spoken language code for the transcript, e.g. "es"; leave it out to detect it'),
      transcriptSpeakerLabels: z.boolean().optional().describe(
        `With includeTranscript: label who is speaking, a speaker ("A", "B", ...) on each segment. Always AI speech-to-text (${AI_PRICE}); not with transcriptMode "captions"`
      ),
      transcriptSpeakersExpected: speakersExpectedField('transcriptSpeakersExpected').optional().describe('With transcriptSpeakerLabels: the most people who speak. The transcript has at most this many speakers; a count higher than the real number of voices adds none, a lower one merges people, possibly the main ones, so leave it out when unsure')
    },
    // Removed and misplaced fields reach REST and get its 400 (#1238)
    forwardsUnlistedFields: true,
    handler: async (args, api) => {
      // A first video too big for the balance downloads at a quality that
      // fits instead of failing (#59); REST callers get the error instead
      const data = await api.request('/import', { method: 'POST', body: { ...args, fitQualityToBalance: true } }) as { jobId?: string }
      return submitGuidance('check_import', data)
    }
  },
  {
    name: 'check_import',
    title: 'Check a download job',
    annotations: READ_ONLY,
    description:
      'Check the status of an import_media job. Once it completes: mediaUrl (a direct download link, valid for 7 days), the file\'s mimeType, filename and codecs, costInDollars (the download) and totalCostInDollars (what was charged: download plus transcript), and the transcript if one was requested.',
    inputSchema: {
      jobId: z.string().describe('Job id returned by import_media')
    },
    handler: async (args, api) => {
      const data = await api.request('/import/status', { query: { id: String(args.jobId) } }) as ImportStatus
      return importStatusText(data)
    }
  }
]
