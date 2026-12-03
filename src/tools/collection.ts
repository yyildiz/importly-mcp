import { z } from 'zod'
import { submitGuidance, statusText } from './import.js'
import { READ_ONLY, PAID_JOB, type ToolDef } from './types.js'
import { PRICES } from '../prices.js'

// One completed list call, whatever the limit
export const COLLECTION_PAGE_PRICE = `$${PRICES.collectionPage}`

// Smaller than REST's default of 50: every item lands in the agent's context
export const DEFAULT_TOOL_LIMIT = 25
const MAX_LIMIT = 200

const limitError = `limit must be a whole number from 1 to ${MAX_LIMIT}`

type CollectionStatus = {
  status?: string
  result?: { nextCursor?: string | null; truncated?: boolean; items?: { isLive?: boolean | null; isCollection?: boolean }[] }
}

// What check_collection_items adds below the JSON: how to get the next page, and what to do with the items
export const collectionStatusText = (data: CollectionStatus) => {
  const text = statusText('check_collection_items', data)
  if (data.status !== 'completed' || !data.result) return text
  const notes: string[] = []
  const items = Array.isArray(data.result.items) ? data.result.items : []
  if (items.some((item) => item.isCollection === true)) {
    notes.push('Items with isCollection true are lists themselves: list them with list_collection_items, not import_media.')
  }
  if (items.some((item) => item.isLive === true)) {
    notes.push('Items with isLive true are live streams that haven\'t ended: importing or transcribing them fails until they end, so skip them.')
  }
  if (data.result.nextCursor) {
    notes.push(`More items: call list_collection_items with the same url and cursor "${data.result.nextCursor}".`)
  } else if (data.result.truncated) {
    notes.push('This is the last page Importly lists for this link: the collection has more items than it returns (at most 5,000).')
  } else {
    notes.push('This is the last page.')
  }
  return `${text}\n\n${notes.join(' ')}`
}

export const collectionTools: ToolDef[] = [
  {
    name: 'list_collection_items',
    title: 'List the items in a playlist, channel or feed',
    annotations: PAID_JOB,
    description:
      'List the items of a collection link: a YouTube playlist or channel, a TikTok profile, a SoundCloud set or profile, a Bandcamp album, a Vimeo showcase, a podcast RSS feed, and other links that stand for many videos or episodes. ' +
      'It downloads nothing: each item comes back with its url, id, title, duration and isLive (duration is null on some sites; get_basic_metadata has it). ' +
      `One page per call, ${COLLECTION_PAGE_PRICE} per page: limit sets the page size (default ${DEFAULT_TOOL_LIMIT}, max ${MAX_LIMIT}), and the next page needs the cursor from the previous result's nextCursor. ` +
      'Async: poll check_collection_items with the returned jobId. ' +
      'To get files, transcripts or metadata, send each item\'s url to import_media, transcribe_media or get_basic_metadata, one item per call. Skip items with isLive true; items with isCollection true are lists themselves, so list them with this tool. ' +
      'Pace the follow-up jobs: an API key can have at most 50 imports (2 running) and 50 transcriptions (3 running) queued or running at once, so submit a few, wait for them to complete, then submit more. ' +
      'A link that is plainly a single video fails with NOT_A_COLLECTION at no charge; a listing that runs and fails because of the link (not a list, private, too large, no response) is charged like a page. ' +
      'Runs the same job as POST /collection in the REST API.',
    inputSchema: {
      url: z.string().describe('Collection link, e.g. https://www.youtube.com/playlist?list=... , a channel, a profile or a podcast feed URL'),
      cursor: z.string().optional().describe('nextCursor from the previous page of the same url, for the next page. Leave it out for the first page'),
      limit: z.number({ error: limitError }).int({ error: limitError }).min(1, { error: limitError }).max(MAX_LIMIT, { error: limitError }).optional()
        .describe(`Items per page, 1 to ${MAX_LIMIT}. Default ${DEFAULT_TOOL_LIMIT}. Each page costs the same, so ask for more when you need the whole list`)
    },
    handler: async (args, api) => {
      const body: Record<string, unknown> = { url: args.url, limit: args.limit ?? DEFAULT_TOOL_LIMIT }
      if (args.cursor !== undefined) body.cursor = args.cursor
      const data = await api.request('/collection', { method: 'POST', body }) as { jobId?: string }
      return submitGuidance('check_collection_items', data)
    }
  },
  {
    name: 'check_collection_items',
    title: 'Check a collection listing job',
    annotations: READ_ONLY,
    description:
      'Check the status of a list_collection_items job. Once it completes: the collection (title, uploader, itemCount when known), items (url, id, title, duration, isLive, isCollection), ' +
      'nextCursor for the next page (null on the last one) and truncated (true when the collection is longer than Importly lists, at most 5,000 items).',
    inputSchema: {
      jobId: z.string().describe('Job id returned by list_collection_items')
    },
    handler: async (args, api) => {
      const data = await api.request('/collection/status', { query: { id: String(args.jobId) } }) as CollectionStatus
      return collectionStatusText(data)
    }
  }
]
