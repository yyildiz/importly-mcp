// Ported from the hosted server's tests (import-dev workers/src/mcp/__tests__/tools.test.ts)
import { describe, it, expect, vi } from 'vitest'
import { z } from 'zod'
import type { ApiClient } from '../src/client.js'
import { allTools } from '../src/tools/all.js'
import crypto from 'node:crypto'
import { buildIntegrationGuide } from '../src/tools/guide.js'

const tool = (name: string) => {
  const found = allTools.find((t) => t.name === name)
  if (!found) throw new Error(`tool ${name} not defined`)
  return found
}

const fakeApi = (data: unknown = {}) => {
  const request = vi.fn().mockResolvedValue(data)
  return { api: { request } as ApiClient, request }
}

describe('tool registration', () => {
  it('exposes exactly the 12 tools with unique names', () => {
    expect(allTools.map((t) => t.name).sort()).toEqual([
      'check_balance',
      'check_basic_metadata',
      'check_collection_items',
      'check_import',
      'check_metadata',
      'check_transcription',
      'get_basic_metadata',
      'get_integration_guide',
      'get_metadata',
      'import_media',
      'list_collection_items',
      'transcribe_media'
    ])
  })

  // Prices agents read must match what the API charges (services/prices.ts)
  it('quotes the current transcription prices', () => {
    const transcribe = tool('transcribe_media')
    const modeHelp = (transcribe.inputSchema as any).mode.description as string
    expect(transcribe.description).toContain('($0.003)')
    // Billed per started minute (#1240)
    expect(transcribe.description).toContain('($0.01/min, billed per started minute, $0.01 minimum)')
    expect(modeHelp).toContain('$0.01/min')
    expect(modeHelp).not.toMatch(/download/i)
    expect(buildIntegrationGuide('node', 'transcribe')).toContain('$0.01/min')
    for (const text of [transcribe.description, modeHelp, buildIntegrationGuide('node', 'transcribe')]) {
      expect(text).not.toMatch(/\$0\.02\/min/)
    }
  })

  // #1289: a failed job isn't always final
  it('the integration guide branches on retryable in every language\'s code', () => {
    for (const language of ['node', 'nextjs', 'python'] as const) {
      const guide = buildIntegrationGuide(language, 'import')
      expect(guide, language).toMatch(/data(\.get\("|\.)retryable/)
      expect(guide, language).toContain('retryAfterSeconds')
      expect(guide, language).toContain('heldDollars')
      expect(guide, language).toContain('The webhook handler below uses it')
    }
    const curl = buildIntegrationGuide('curl', 'import')
    expect(curl).toContain('`retryable`')
    expect(curl).toContain('topping up isn\'t needed')
    // The curl code has no handler of its own
    expect(curl).not.toContain('The webhook handler below')
    expect(curl).toContain('https://www.importly.io/docs/webhooks#verify-signatures')
  })

  it('submit tools point agents at get_integration_guide', () => {
    for (const name of ['import_media', 'transcribe_media', 'get_metadata']) {
      expect(tool(name).description).toContain('get_integration_guide')
    }
  })

  // Claude's and ChatGPT's directories both require a title and explicit
  // read/destructive hints on every tool; clients use them to decide when to
  // ask the user before running a tool.
  it('every tool has a title and explicit boolean annotations', () => {
    for (const t of allTools) {
      expect(t.title, t.name).toMatch(/\S/)
      expect(typeof t.annotations.readOnlyHint, t.name).toBe('boolean')
      expect(typeof t.annotations.destructiveHint, t.name).toBe('boolean')
      expect(typeof t.annotations.openWorldHint, t.name).toBe('boolean')
    }
  })

  it('only free lookups are read-only; tools that start a paid job are not', () => {
    const readOnly = allTools.filter((t) => t.annotations.readOnlyHint).map((t) => t.name).sort()
    expect(readOnly).toEqual([
      'check_balance',
      'check_basic_metadata',
      'check_collection_items',
      'check_import',
      'check_metadata',
      'check_transcription',
      'get_integration_guide'
    ])
    // Spending credits isn't deleting or overwriting anything
    for (const t of allTools) expect(t.annotations.destructiveHint, t.name).toBe(false)
  })

  it('every tool has a meaningful description', () => {
    for (const t of allTools) expect(t.description.length).toBeGreaterThan(40)
  })
})

describe('import tools', () => {
  it('import_media submits and returns jobId with polling guidance', async () => {
    const { api, request } = fakeApi({ jobId: 'j1', status: 'queued' })
    const text = await tool('import_media').handler({ url: 'https://youtube.com/watch?v=x', videoQuality: '720p' }, api)
    expect(request).toHaveBeenCalledWith('/import', { method: 'POST', body: { url: 'https://youtube.com/watch?v=x', videoQuality: '720p', fitQualityToBalance: true } })
    expect(text).toContain('"jobId": "j1"')
    expect(text).toContain('check_import')
  })

  it('import_media offers transcriptMode and forwards it (#1218)', async () => {
    const { api, request } = fakeApi({ jobId: 'j1', status: 'queued' })
    await tool('import_media').handler({ url: 'https://youtube.com/watch?v=x', includeTranscript: true, transcriptMode: 'captions' }, api)
    expect(request.mock.calls[0][1].body).toMatchObject({ includeTranscript: true, transcriptMode: 'captions' })
    const help = (tool('import_media').inputSchema as any).transcriptMode.description as string
    expect(help).toMatch(/auto \(default\)/)
    expect(help).not.toMatch(/provider/i)
  })

  it('import_media offers transcriptSpeakerLabels and forwards it (#1222)', async () => {
    const { api, request } = fakeApi({ jobId: 'j1', status: 'queued' })
    await tool('import_media').handler({ url: 'https://youtube.com/watch?v=x', includeTranscript: true, transcriptSpeakerLabels: true, transcriptSpeakersExpected: 2 }, api)
    expect(request.mock.calls[0][1].body).toMatchObject({ includeTranscript: true, transcriptSpeakerLabels: true, transcriptSpeakersExpected: 2 })
    expect((tool('import_media').inputSchema as any).transcriptSpeakerLabels.description).toMatch(/speaker/)
  })

  it('import_media forwards maxCostDollars', async () => {
    const { api, request } = fakeApi({ jobId: 'j1', status: 'queued' })
    await tool('import_media').handler({ url: 'https://youtube.com/watch?v=x', maxCostDollars: 0.05 }, api)
    expect(request.mock.calls[0][1].body).toEqual({ url: 'https://youtube.com/watch?v=x', maxCostDollars: 0.05, fitQualityToBalance: true })
    expect(tool('import_media').inputSchema.maxCostDollars).toBeDefined()
  })

  it('check_import says to poll again when the file is ready but its transcript still runs (#1237)', async () => {
    const { api } = fakeApi({ jobId: 'j1', status: 'completed', result: { mediaUrl: 'https://x', transcript: { status: 'running', transcribeJobId: 't1' } } })
    const text = await tool('check_import').handler({ jobId: 'j1' }, api)
    expect(text).toMatch(/transcript is still running/)
    expect(text).toContain('check_transcription with jobId "t1"')
  })

  it('check_import passes the job id and repeats guidance while running', async () => {
    const { api, request } = fakeApi({ jobId: 'j1', status: 'running' })
    const text = await tool('check_import').handler({ jobId: 'j1' }, api)
    expect(request).toHaveBeenCalledWith('/import/status', { query: { id: 'j1' } })
    expect(text).toContain('running')
    expect(text).toContain('poll')
  })

  // #59: a first video too big for the free credit downloads at a quality that fits
  it('import_media always asks for the highest quality the balance covers', async () => {
    const { api, request } = fakeApi({ jobId: 'j1', status: 'queued' })
    await tool('import_media').handler({ url: 'https://youtube.com/watch?v=x' }, api)
    expect(request.mock.calls[0][1].body.fitQualityToBalance).toBe(true)
    expect(tool('import_media').description).toMatch(/highest quality the balance covers/)
  })

  it('check_import names the quality used when the balance decided it', async () => {
    const { api } = fakeApi({
      jobId: 'j1',
      status: 'completed',
      result: { mediaUrl: 'https://cdn.test/f.mp4', videoQuality: '360p', requestedVideoQuality: '720p', costInDollars: 2.9 },
    })
    const text = await tool('check_import').handler({ jobId: 'j1' }, api)
    expect(text).toContain('"videoQuality": "360p"')
    expect(text).toContain('Downloaded at 360p, not the requested 720p')
    expect(text).toContain('importly.io/dashboard')
  })

  it('check_import says nothing about quality on a normal import', async () => {
    const { api } = fakeApi({ jobId: 'j1', status: 'completed', result: { mediaUrl: 'https://cdn.test/f.mp4' } })
    const text = await tool('check_import').handler({ jobId: 'j1' }, api)
    expect(text).not.toContain('Downloaded at')
  })

  it('check_import tells the agent to ask for credits when nothing fits', async () => {
    const { api } = fakeApi({
      jobId: 'j1',
      status: 'failed',
      code: 'INSUFFICIENT_BALANCE',
      message: 'Insufficient balance for estimated cost: …',
      estimatedCostDollars: 0.5,
      balanceDollars: 0.005,
      affordableVideoQuality: null,
    })
    const text = await tool('check_import').handler({ jobId: 'j1' }, api)
    expect(text).toContain('"balanceDollars": 0.005')
    expect(text).toContain('add credits at https://www.importly.io/dashboard')
    expect(text).not.toContain('retry with videoQuality')
  })

  it('check_import returns the bare result when completed', async () => {
    const { api } = fakeApi({ jobId: 'j1', status: 'completed', result: { downloadUrl: 'https://cdn.test/f.mp4' } })
    const text = await tool('check_import').handler({ jobId: 'j1' }, api)
    expect(text).toContain('downloadUrl')
    expect(text).not.toContain('poll again')
  })
})

describe('metadata tools', () => {
  it.each([
    ['get_metadata', '/metadata', 'check_metadata'],
    ['get_basic_metadata', '/metadata/basic', 'check_basic_metadata']
  ])('%s submits to %s and points at %s', async (toolName, path, checkTool) => {
    const { api, request } = fakeApi({ jobId: 'j2', status: 'queued' })
    const text = await tool(toolName).handler({ url: 'https://youtube.com/watch?v=x' }, api)
    expect(request.mock.calls[0][0]).toBe(path)
    expect(text).toContain(checkTool)
  })

  it.each([
    ['check_metadata', '/metadata/status'],
    ['check_basic_metadata', '/metadata/basic/status']
  ])('%s polls %s', async (toolName, path) => {
    const { api, request } = fakeApi({ jobId: 'j2', status: 'completed', result: { title: 'Me at the zoo', duration: 19 } })
    const text = await tool(toolName).handler({ jobId: 'j2' }, api)
    expect(request).toHaveBeenCalledWith(path, { query: { id: 'j2' } })
    expect(text).toContain('Me at the zoo')
  })
})

// #506: list a playlist, channel or feed, then send each item to the other tools
describe('collection tools', () => {
  it('list_collection_items asks REST for a small page by default', async () => {
    const { api, request } = fakeApi({ jobId: 'c1', status: 'queued' })
    const text = await tool('list_collection_items').handler({ url: 'https://www.youtube.com/playlist?list=PL1' }, api)
    expect(request).toHaveBeenCalledWith('/collection', { method: 'POST', body: { url: 'https://www.youtube.com/playlist?list=PL1', limit: 25 } })
    expect(text).toContain('"jobId": "c1"')
    expect(text).toContain('check_collection_items')
  })

  it('list_collection_items forwards cursor and limit', async () => {
    const { api, request } = fakeApi({ jobId: 'c2', status: 'queued' })
    await tool('list_collection_items').handler({ url: 'https://www.youtube.com/playlist?list=PL1', cursor: 'abc.def', limit: 200 }, api)
    expect(request.mock.calls[0][1].body).toEqual({ url: 'https://www.youtube.com/playlist?list=PL1', cursor: 'abc.def', limit: 200 })
  })

  it('limit is a whole number from 1 to 200', () => {
    const limit = z.object(tool('list_collection_items').inputSchema).shape.limit as z.ZodType
    expect(limit.safeParse(200).success).toBe(true)
    expect(limit.safeParse(undefined).success).toBe(true)
    for (const bad of [0, 201, 2.5]) {
      const parsed = limit.safeParse(bad)
      expect(parsed.success, String(bad)).toBe(false)
      expect(parsed.error?.issues[0].message).toBe('limit must be a whole number from 1 to 200')
    }
  })

  it('tells the agent what a collection is, the price, and how to pace the follow-up jobs', () => {
    const description = tool('list_collection_items').description
    expect(description).toMatch(/playlist/)
    expect(description).toMatch(/channel/)
    expect(description).toMatch(/podcast RSS feed/)
    expect(description).toMatch(/downloads nothing/)
    expect(description).toContain('$0.003 per page')
    expect(description).toMatch(/one item per call/)
    expect(description).toMatch(/isCollection true are lists themselves/)
    expect(description).toMatch(/Skip items with isLive true/)
    expect(description).toMatch(/submit a few, wait for them to complete, then submit more/)
    expect(description).not.toMatch(/yt-?dlp|prox/i)
  })

  // The pacing numbers agents read must be the limits REST enforces
  it('check_collection_items polls /collection/status and points at the next page', async () => {
    const { api, request } = fakeApi({
      jobId: 'c1',
      status: 'completed',
      result: {
        collection: { id: 'PL1', title: 'Talks', uploader: 'Someone', itemCount: 60 },
        items: [{ id: 'a', url: 'https://www.youtube.com/watch?v=a', title: 'A', duration: 10, isLive: false, isCollection: false }],
        nextCursor: 'next.sig',
        truncated: false,
        costInDollars: 0.003,
      },
    })
    const text = await tool('check_collection_items').handler({ jobId: 'c1' }, api)
    expect(request).toHaveBeenCalledWith('/collection/status', { query: { id: 'c1' } })
    expect(text).toContain('"title": "Talks"')
    expect(text).toContain('call list_collection_items with the same url and cursor "next.sig"')
    expect(text).not.toMatch(/isCollection true|isLive true/)
  })

  it('check_collection_items says when a page has lists or live streams in it', async () => {
    const { api } = fakeApi({
      jobId: 'c1',
      status: 'completed',
      result: {
        items: [
          { id: 'v', url: 'https://www.youtube.com/@x/videos', title: 'Videos', duration: null, isLive: null, isCollection: true },
          { id: 'l', url: 'https://www.youtube.com/watch?v=l', title: 'Live', duration: null, isLive: true, isCollection: false },
        ],
        nextCursor: null,
        truncated: false,
      },
    })
    const text = await tool('check_collection_items').handler({ jobId: 'c1' }, api)
    expect(text).toMatch(/isCollection true are lists themselves/)
    expect(text).toMatch(/isLive true are live streams/)
    expect(text).toContain('This is the last page.')
  })

  it('check_collection_items says when the list was cut short', async () => {
    const { api } = fakeApi({ jobId: 'c1', status: 'completed', result: { items: [], nextCursor: null, truncated: true } })
    const text = await tool('check_collection_items').handler({ jobId: 'c1' }, api)
    expect(text).toMatch(/more items than it returns/)
  })

  it('check_collection_items repeats the polling guidance while running and returns failures as they are', async () => {
    const running = await tool('check_collection_items').handler({ jobId: 'c1' }, fakeApi({ jobId: 'c1', status: 'running' }).api)
    expect(running).toContain('poll check_collection_items again')
    const failed = await tool('check_collection_items').handler({ jobId: 'c1' }, fakeApi({ jobId: 'c1', status: 'failed', code: 'NOT_A_COLLECTION', message: 'x' }).api)
    expect(failed).toContain('NOT_A_COLLECTION')
    expect(failed).not.toMatch(/poll|cursor/)
  })
})

describe('transcribe tools', () => {
  // One call gets a transcript (#57): captions, AI fallback, result inline
  it('transcribe_media asks for mode auto and waits for the result', async () => {
    const { api, request } = fakeApi({ jobId: 'j3', status: 'queued' })
    const text = await tool('transcribe_media').handler({ url: 'https://youtube.com/watch?v=x', language: 'en' }, api)
    expect(request).toHaveBeenCalledWith('/transcribe', {
      method: 'POST', body: { url: 'https://youtube.com/watch?v=x', language: 'en', mode: 'auto', wait: 30 },
    })
    expect(text).toContain('check_transcription')
  })

  it('transcribe_media forwards speakerLabels next to mode auto (#1222)', async () => {
    const { api, request } = fakeApi({ jobId: 'j3', status: 'queued' })
    await tool('transcribe_media').handler({ url: 'https://youtube.com/watch?v=x', speakerLabels: true, speakersExpected: 3 }, api)
    expect(request.mock.calls[0][1].body).toMatchObject({ speakerLabels: true, speakersExpected: 3, mode: 'auto' })
    expect(tool('transcribe_media').description).toMatch(/speakerLabels/)
  })

  it('transcribe_media returns the finished transcript with no polling step', async () => {
    const { api } = fakeApi({ jobId: 'j3', status: 'completed', result: { text: 'alright so here we are', source: 'importly' } })
    const text = await tool('transcribe_media').handler({ url: 'https://youtube.com/watch?v=x' }, api)
    expect(text).toContain('alright so here we are')
    expect(text).not.toMatch(/poll/)
  })

  it('transcribe_media passes mode and maxCostDollars through', async () => {
    const { api, request } = fakeApi({ jobId: 'j4', status: 'queued' })
    await tool('transcribe_media').handler({ url: 'https://tiktok.com/@a/video/1', mode: 'captions', maxCostDollars: 0.5 }, api)
    expect(request.mock.calls[0][1].body).toEqual({ url: 'https://tiktok.com/@a/video/1', mode: 'captions', maxCostDollars: 0.5, wait: 30 })
  })

  // #1218: provider is no longer in the schema, but a call that still sends it means ai
  it('transcribe_media treats provider importly alone as mode ai, as before modes existed', async () => {
    const { api, request } = fakeApi({ jobId: 'j4', status: 'queued' })
    await tool('transcribe_media').handler({ url: 'https://tiktok.com/@a/video/1', provider: 'importly', maxCostDollars: 0.5 }, api)
    expect(request.mock.calls[0][1].body).toEqual({ url: 'https://tiktok.com/@a/video/1', provider: 'importly', mode: 'ai', maxCostDollars: 0.5, wait: 30 })
  })

  it('transcribe_media describes the auto fallback and the cost cap', () => {
    const { description, inputSchema } = tool('transcribe_media')
    expect(description).toContain('mode "auto"')
    expect(description).toContain('maxCostDollars')
    expect(description).not.toContain('TRANSCRIPTION_PROVIDER_REQUIRED')
    expect(inputSchema.mode).toBeDefined()
    // Deprecated (#1218): mode picks the source
    expect(inputSchema.provider).toBeUndefined()
    expect(JSON.stringify({ description, mode: (inputSchema.mode as any).description })).not.toMatch(/provider/i)
  })

  // #1240: the REST reply's "Poll GET /transcribe/status" is for REST callers;
  // the agent gets one next step, and queued isn't called running
  it('transcribe_media gives one MCP next step when the wait runs out', async () => {
    const restMessage = 'Transcription is still running. Poll GET /transcribe/status?id=j3.'
    const { api } = fakeApi({ jobId: 'j3', status: 'running', message: restMessage })
    const text = await tool('transcribe_media').handler({ url: 'https://youtube.com/watch?v=x' }, api)
    expect(text).not.toContain('GET /transcribe/status')
    expect(text).toContain('still running')
    expect(text).toContain('poll check_transcription with jobId "j3"')

    const queued = await tool('transcribe_media').handler({ url: 'https://youtube.com/watch?v=x' }, fakeApi({ jobId: 'j3', status: 'queued', message: 'x' }).api)
    expect(queued).toContain('queued and hasn\'t started yet')
    expect(queued).not.toContain('still running')
  })

  it('does not promise the transcript in one call', () => {
    expect(tool('transcribe_media').description).not.toMatch(/usually returns/i)
    expect(tool('transcribe_media').description).toMatch(/jobId to poll/)
  })

  it('spells out the retry when the media has no captions', async () => {
    const failed = { jobId: 'j3', status: 'failed', code: 'TRANSCRIPTION_PROVIDER_REQUIRED', message: 'This media has no captions.', quote: { provider: 'importly', estimatedMinutes: 3, estimatedCostDollars: 0.03 } }
    for (const name of ['transcribe_media', 'check_transcription']) {
      const text = await tool(name).handler({ url: 'https://youtube.com/watch?v=x', jobId: 'j3' }, fakeApi(failed).api)
      expect(text, name).toContain('mode "auto" or "ai" (about $0.03)')
    }
    const other = await tool('check_transcription').handler({ jobId: 'j3' }, fakeApi({ ...failed, code: 'VIDEO_PRIVATE' }).api)
    expect(other).not.toContain('mode "auto"')
  })

  // #1252: speech-to-text turns down a language it doesn't take, so the retry leaves it out
  it('spells out a retry without the language when speech-to-text doesn\'t take it', async () => {
    const failed = { jobId: 'j3', status: 'failed', code: 'TRANSCRIPTION_PROVIDER_REQUIRED', message: "This media has no captions in 'ga'. It has captions in en. Speech-to-text doesn't take 'ga': ...", quote: { estimatedCostDollars: 0.01 } }
    const text = await tool('check_transcription').handler({ jobId: 'j3' }, fakeApi(failed).api)
    expect(text).toContain('call transcribe_media again without language (the spoken language is detected) and with mode "ai" (about $0.01)')
    expect(text).not.toContain('mode "auto" or "ai"')
  })

  // #1289: captions in other languages mean the language asked for probably isn't spoken
  it('spells out a retry without the language when the media has captions in others', async () => {
    const failed = { jobId: 'j3', status: 'failed', code: 'TRANSCRIPTION_PROVIDER_REQUIRED', message: "This media has no captions in 'es'. It has captions in en, de: ... AI speech-to-text transcribes the spoken language and doesn't translate: ...", quote: { estimatedCostDollars: 0.01 } }
    const text = await tool('check_transcription').handler({ jobId: 'j3' }, fakeApi(failed).api)
    expect(text).toContain('call transcribe_media again without language (the spoken language is detected) and with mode "ai" (about $0.01)')
  })

  it('tells a captions-only job still running to expect captions, not speech-to-text (#1252)', async () => {
    const text = await tool('transcribe_media').handler({ url: 'https://youtube.com/watch?v=x', mode: 'captions' }, fakeApi({ jobId: 'j3', status: 'running' }).api)
    expect(text).toContain('Fetching captions can take up to a minute')
    expect(text).not.toContain('Speech-to-text')
    const auto = await tool('transcribe_media').handler({ url: 'https://youtube.com/watch?v=x' }, fakeApi({ jobId: 'j3', status: 'running' }).api)
    expect(auto).toContain('Speech-to-text on long media can take a few minutes')
  })

  it('check_import gives the next step for a skipped transcript, without a new download (#1252)', async () => {
    const { api } = fakeApi({ jobId: 'j1', status: 'completed', result: { mediaUrl: 'https://x', transcript: { status: 'skipped', reason: 'This media has no captions.', costInDollars: 0 } } })
    const text = await tool('check_import').handler({ jobId: 'j1' }, api)
    expect(text).toContain('To get a transcript without downloading again, call transcribe_media on the same URL, with mode "ai" for speech-to-text ($0.01/min).')
  })

  it('check_import suggests a caption language, not only "ai", when the media has captions in others (#1273)', async () => {
    const transcript = { status: 'skipped', reason: "This media has no captions in 'es'. It has captions in en, de: …", availableCaptionLanguages: ['en', 'de'], costInDollars: 0 }
    const { api } = fakeApi({ jobId: 'j1', status: 'completed', result: { mediaUrl: 'https://x', transcript } })
    const text = await tool('check_import').handler({ jobId: 'j1' }, api)
    expect(text).toContain('call transcribe_media on the same URL with language set to one of its caption languages (en, de), e.g. "en", and mode "auto" or "captions" ($0.003)')
    // #1289: speech-to-text doesn't translate, so the retry leaves the language out
    expect(text).toContain('or with mode "ai" and language left out, so speech-to-text detects the spoken language ($0.01/min')
    expect(text).not.toContain('which language to send')
  })

  it('check_import names totalCostInDollars, not only costInDollars (#1252)', () => {
    expect(tool('check_import').description).toContain('totalCostInDollars (what was charged: download plus transcript)')
  })

  // #1288: a count that's too high no longer invents speakers
  it('says speakersExpected is an upper bound that a higher count adds none to', () => {
    for (const description of [
      (tool('transcribe_media').inputSchema as any).speakersExpected.description,
      (tool('import_media').inputSchema as any).transcriptSpeakersExpected.description,
    ]) {
      expect(description).toMatch(/at most this many speakers/)
      expect(description).toMatch(/higher than the real number of voices adds none/)
      expect(description).not.toMatch(/exactly|brief voices/)
    }
  })

  it('check_transcription returns transcript on completion', async () => {
    const { api, request } = fakeApi({ jobId: 'j3', status: 'completed', result: { text: 'alright so here we are', segments: [] } })
    const text = await tool('check_transcription').handler({ jobId: 'j3' }, api)
    expect(request).toHaveBeenCalledWith('/transcribe/status', { query: { id: 'j3' } })
    expect(text).toContain('alright so here we are')
  })
})

describe('check_balance', () => {
  it('reports the balance with a hosted dashboard link', async () => {
    const { api, request } = fakeApi({ balance: 1.42, currency: 'USD' })
    const text = await tool('check_balance').handler({}, api)
    expect(request.mock.calls[0][0]).toBe('/balance')
    expect(text).toContain('$1.42')
    expect(text).toContain('utm_campaign=server')
  })
})

describe('get_integration_guide', () => {
  const LANGUAGES = ['node', 'nextjs', 'python', 'curl'] as const
  const USE_CASES = ['import', 'transcribe', 'metadata'] as const

  it('makes no API call and defaults to node + import', async () => {
    const { api, request } = fakeApi()
    const text = await tool('get_integration_guide').handler({}, api)
    expect(request).not.toHaveBeenCalled()
    expect(text).toBe(buildIntegrationGuide('node', 'import'))
  })

  for (const language of LANGUAGES) {
    for (const useCase of USE_CASES) {
      it(`${language}/${useCase}: env-var key, endpoint, webhook + polling, docs links`, () => {
        const guide = buildIntegrationGuide(language, useCase)
        expect(guide).toContain('IMPORTLY_API_KEY')
        expect(guide).not.toMatch(/Bearer [a-zA-Z0-9_]{12,}/)
        expect(guide).toContain(`https://api.importly.io/${useCase}`)
        expect(guide).toContain(`/${useCase}/status?id=`)
        expect(guide).toContain('webhookUrl')
        expect(guide).toContain('https://www.importly.io/llms-full.txt')
        expect(guide).toContain(`https://www.importly.io/docs/endpoints/${useCase}.md`)
      })
    }
  }

  it('emits Node code that parses, with no leftovers from the port', () => {
    for (const useCase of USE_CASES) {
      const guide = buildIntegrationGuide('node', useCase)
      const code = guide.split('```javascript\n')[1].split('\n```')[0].replace(/^export /gm, '').replace(/^import .*$/gm, '')
      expect(() => new Function(code)).not.toThrow()
    }
    for (const language of LANGUAGES) {
      for (const useCase of USE_CASES) {
        expect(buildIntegrationGuide(language, useCase)).not.toContain('api.request')
      }
    }
  })

  it('covers the transcript options and price on an import (#1273)', () => {
    const guide = buildIntegrationGuide('node', 'import')
    expect(guide).toContain('`transcriptMode` `auto` (the default) it uses the media\'s captions ($0.003), else AI speech-to-text ($0.01/min')
    expect(guide).toContain('`transcriptSpeakerLabels: true`')
    expect(guide).toContain('`maxCostDollars` caps the download plus the transcript')
    expect(guide).toContain('`skipped` with a `reason`, or `running`')
  })

  it('tells the agent where the result lives', () => {
    expect(buildIntegrationGuide('node', 'import')).toContain('result.mediaUrl')
    expect(buildIntegrationGuide('node', 'transcribe')).toContain('result.text')
  })

  it('says failed jobs send a webhook and shows handlers checking success (#442)', () => {
    for (const language of LANGUAGES) {
      for (const useCase of USE_CASES) {
        const guide = buildIntegrationGuide(language, useCase)
        expect(guide).not.toMatch(/fail\w* jobs? (never|do not|don't) fire webhooks/i)
        // Deliveries are retried for about 21 hours (#500)
        expect(guide).not.toMatch(/aren't retried|never retried|no retries|POSTs to webhookUrl once/i)
        expect(guide).toContain('success: false')
        expect(guide).not.toContain('your-app.com')
        if (language !== 'curl') expect(guide).toMatch(/if \(?(body\[")?success/)
      }
    }
  })

  it('handlers verify the signature from the raw body (#630)', () => {
    for (const language of ['node', 'nextjs', 'python'] as const) {
      for (const useCase of USE_CASES) {
        const guide = buildIntegrationGuide(language, useCase)
        expect(guide).toContain('Importly-Signature')
        expect(guide).toContain('IMPORTLY_WEBHOOK_SECRET')
        expect(guide).not.toContain('express.json()')
        expect(guide).not.toMatch(/request\.json\(\) \/\/ result fields/)
      }
    }
  })

  it('warns against exposing the key to the browser', () => {
    expect(buildIntegrationGuide('nextjs', 'import')).toMatch(/never .*browser|server-side only/i)
  })
})
