import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { ApiClient } from '../src/client.js'
import { buildMcpServer } from '../src/server.js'
import { VERSION } from '../src/version.js'

// Through tools/call, as a client sends it (#1238): the SDK parses the
// arguments against each tool's schema, which used to drop every field the
// schema doesn't list. handler() tests never saw that.
describe('MCP tools/call forwards what REST needs to see', () => {
  let client: Client
  const request = vi.fn()

  beforeEach(async () => {
    request.mockReset().mockResolvedValue({ jobId: 'j1', status: 'queued' })
    const server = buildMcpServer({ request } as ApiClient)
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    client = new Client({ name: 'tools-call-test', version: '1.0.0' })
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  })

  afterEach(async () => { await client.close() })

  const bodyOf = () => request.mock.calls[0][1].body

  it('check_import says to call again, not to add credits, when running imports held the balance (#1270)', async () => {
    request.mockResolvedValue({ jobId: 'j1', status: 'failed', code: 'INSUFFICIENT_BALANCE', message: 'Insufficient balance for estimated cost', heldDollars: 1, retryable: true, retryAfterSeconds: 60 })
    const result: any = await client.callTool({ name: 'check_import', arguments: { jobId: '9b2c7c1e-0f5e-4a8e-9a7d-2f6b1d1c0a11' } })
    const text = result.content[0].text as string
    expect(text).toContain('hold another $1.00 on top of the free balance')
    expect(text).toContain('Call import_media again in about a minute')
    expect(text).not.toContain('add credits at')
  })

  it('transcribe_media passes the removed own-key fields to REST, for its 400', async () => {
    await client.callTool({ name: 'transcribe_media', arguments: { url: 'https://youtube.com/watch?v=x', provider: 'other-vendor', apiKey: 'k-1', providerOptions: { diarize: true } } })
    expect(bodyOf()).toMatchObject({ provider: 'other-vendor', apiKey: 'k-1', providerOptions: { diarize: true } })
  })

  it('transcribe_media reads the deprecated provider "importly" alone as mode ai', async () => {
    await client.callTool({ name: 'transcribe_media', arguments: { url: 'https://youtube.com/watch?v=x', provider: 'importly' } })
    expect(bodyOf()).toMatchObject({ provider: 'importly', mode: 'ai', wait: 30 })
  })

  it('transcribe_media lets mode win next to provider "importly", as REST does', async () => {
    await client.callTool({ name: 'transcribe_media', arguments: { url: 'https://youtube.com/watch?v=x', provider: 'importly', mode: 'auto' } })
    expect(bodyOf()).toMatchObject({ provider: 'importly', mode: 'auto' })
  })

  it('transcribe_media passes /import field names to REST, for its 400', async () => {
    await client.callTool({ name: 'transcribe_media', arguments: { url: 'https://youtube.com/watch?v=x', transcriptSpeakerLabels: true } })
    expect(bodyOf()).toMatchObject({ transcriptSpeakerLabels: true })
  })

  it('import_media passes the removed own-key fields and /transcribe names to REST', async () => {
    await client.callTool({ name: 'import_media', arguments: { url: 'https://youtube.com/watch?v=x', includeTranscript: true, transcriptProvider: 'openai', transcriptApiKey: 'k-2', speakerLabels: true } })
    expect(bodyOf()).toMatchObject({ transcriptProvider: 'openai', transcriptApiKey: 'k-2', speakerLabels: true, fitQualityToBalance: true })
  })

  it('import_media sends transcript settings without includeTranscript as they are, so REST turns them down', async () => {
    await client.callTool({ name: 'import_media', arguments: { url: 'https://youtube.com/watch?v=x', transcriptMode: 'ai' } })
    expect(bodyOf()).toEqual({ url: 'https://youtube.com/watch?v=x', transcriptMode: 'ai', fitQualityToBalance: true })
  })

  it('shows REST\'s 400 to the agent as a tool error', async () => {
    const { ImportlyApiError: McpApiError } = await import('../src/client.js')
    request.mockRejectedValueOnce(new McpApiError('transcriptMode needs includeTranscript: true. Add includeTranscript: true for a transcript, or remove transcriptMode.'))
    const result = await client.callTool({ name: 'import_media', arguments: { url: 'https://youtube.com/watch?v=x', transcriptMode: 'ai' } })
    expect(result.isError).toBe(true)
    expect((result.content as Array<{ text: string }>)[0].text).toMatch(/needs includeTranscript: true/)
  })

  it('still checks the listed fields\' types', async () => {
    const result = await client.callTool({ name: 'import_media', arguments: { url: 'https://youtube.com/watch?v=x', includeTranscript: 'yes' } })
    expect(result.isError).toBe(true)
    expect(request).not.toHaveBeenCalled()
  })

  it('keeps the removed fields out of the advertised schemas (#1218)', async () => {
    const { tools } = await client.listTools()
    const transcribe = tools.find((t) => t.name === 'transcribe_media')!
    const importMedia = tools.find((t) => t.name === 'import_media')!
    expect(Object.keys(transcribe.inputSchema.properties ?? {})).not.toContain('provider')
    expect(Object.keys(importMedia.inputSchema.properties ?? {})).not.toContain('transcriptProvider')
  })
})

// #1252: REST reads null as left out; MCP turned it down, and dropped
// misspelled fields without a word
describe('MCP tools/call: null, unknown fields and the advertised schema', () => {
  let client: Client
  const request = vi.fn()

  beforeEach(async () => {
    request.mockReset().mockResolvedValue({ jobId: 'j1', status: 'queued' })
    const server = buildMcpServer({ request } as ApiClient)
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    client = new Client({ name: 'tools-call-test', version: '1.0.0' })
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  })

  afterEach(async () => { await client.close() })

  const textOf = (result: Awaited<ReturnType<Client['callTool']>>) => (result.content as Array<{ text: string }>)[0].text

  it('reads null as left out on transcribe_media, as REST does', async () => {
    const result = await client.callTool({ name: 'transcribe_media', arguments: { url: 'https://youtube.com/watch?v=x', language: null, mode: null, speakerLabels: null, maxCostDollars: null } })
    expect(result.isError).toBeFalsy()
    expect(request.mock.calls[0][1].body).toEqual({ url: 'https://youtube.com/watch?v=x', mode: 'auto', wait: 30 })
  })

  it('reads null as left out on import_media', async () => {
    const result = await client.callTool({ name: 'import_media', arguments: { url: 'https://youtube.com/watch?v=x', videoQuality: null, includeTranscript: null, transcriptMode: null } })
    expect(result.isError).toBeFalsy()
    expect(request.mock.calls[0][1].body).toEqual({ url: 'https://youtube.com/watch?v=x', fitQualityToBalance: true })
  })

  it('turns down an unknown field with a did-you-mean, before any API call', async () => {
    const result = await client.callTool({ name: 'transcribe_media', arguments: { url: 'https://youtube.com/watch?v=x', speaker_labels: true } })
    expect(result.isError).toBe(true)
    expect(textOf(result)).toMatch(/^transcribe_media has no field "speaker_labels" \(did you mean speakerLabels\?\)\. Its fields: url, language/)
    expect(request).not.toHaveBeenCalled()
  })

  // #1289: transcribe_media took wait and ignored it
  it.each(['transcribe_media', 'import_media'])('%s turns down wait, which it would ignore', async (name) => {
    const result = await client.callTool({ name, arguments: { url: 'https://youtube.com/watch?v=x', wait: 0 } })
    expect(result.isError).toBe(true)
    expect(textOf(result)).toMatch(new RegExp(`^${name} has no field "wait"\\..*The tool already waits`))
    expect(request).not.toHaveBeenCalled()
  })

  it('suggests audioFormat for format on import_media (#1273)', async () => {
    const result = await client.callTool({ name: 'import_media', arguments: { url: 'https://youtube.com/watch?v=x', format: 'mp3' } })
    expect(textOf(result)).toMatch(/"format" \(did you mean audioFormat\?\)/)
  })

  // #1273: zod's "Invalid option: expected one of…" didn't say what to send
  it.each([
    ['transcribe_media', { mode: 'importly' }, 'mode must be auto, captions or ai. For speech-to-text, send mode: "ai"'],
    ['transcribe_media', { speakerLabels: true, speakersExpected: 0 }, 'speakersExpected must be a whole number from 1 to 50'],
    ['import_media', { includeTranscript: true, transcriptMode: 'whisper' }, 'transcriptMode must be auto, captions or ai'],
    ['import_media', { includeTranscript: true, transcriptSpeakerLabels: true, transcriptSpeakersExpected: 1.5 }, 'transcriptSpeakersExpected must be a whole number from 1 to 50'],
  ])('words a bad %s value as REST does: %j', async (name, args, message) => {
    const result = await client.callTool({ name, arguments: { url: 'https://youtube.com/watch?v=x', ...args } }).catch((e: Error) => ({ isError: true, content: [{ text: e.message }] }))
    expect(result.isError).toBe(true)
    expect((result.content as Array<{ text: string }>)[0].text).toContain(message)
    expect(request).not.toHaveBeenCalled()
  })

  it('suggests the transcript* name on import_media', async () => {
    const result = await client.callTool({ name: 'import_media', arguments: { url: 'https://youtube.com/watch?v=x', includeTranscript: true, diarize: true } })
    expect(textOf(result)).toMatch(/"diarize" \(did you mean transcriptSpeakerLabels\?\)/)
  })

  it('still hands REST the fields it answers or honours', async () => {
    await client.callTool({ name: 'import_media', arguments: { url: 'https://youtube.com/watch?v=x', webhookUrl: 'https://app.test/hook', storagePath: 'clips' } })
    expect(request.mock.calls[0][1].body).toMatchObject({ webhookUrl: 'https://app.test/hook', storagePath: 'clips' })
  })

  it('advertises no additionalProperties on any tool, and null on optional fields', async () => {
    const { tools } = await client.listTools()
    for (const tool of tools) expect(tool.inputSchema).not.toHaveProperty('additionalProperties')
    const transcribe = tools.find((t) => t.name === 'transcribe_media')!
    expect(JSON.stringify(transcribe.inputSchema.properties?.language)).toContain('null')
    expect(transcribe.inputSchema.required).toEqual(['url'])
  })

  it('puts each optional field\'s description at the field, next to its anyOf with null (#1273)', async () => {
    const { tools } = await client.listTools()
    const transcribe = tools.find((t) => t.name === 'transcribe_media')!.inputSchema.properties as Record<string, any>
    const importMedia = tools.find((t) => t.name === 'import_media')!.inputSchema.properties as Record<string, any>
    for (const field of [transcribe.mode, transcribe.speakersExpected, importMedia.transcriptMode]) {
      expect(field.anyOf).toBeDefined()
      expect(field.description).toEqual(expect.any(String))
      expect(field.anyOf[0]).not.toHaveProperty('description')
    }
    expect(transcribe.mode.description).toMatch(/^auto \(default\)/)
  })

  it('reports the server version that goes with these schemas', () => {
    expect(client.getServerVersion()).toEqual({ name: 'importly', version: VERSION })
  })
})
