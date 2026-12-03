// The field a misspelled or foreign name most likely meant (#1252, #1288):
// speaker_labels → speakerLabels, diarize → speakerLabels. The MCP media
// tools and the REST routes both use it, so the two name the same field.

/** Other names callers reach for: other APIs' names for our fields */
const ALIASES: Record<string, string> = { diarize: 'speakerLabels', diarization: 'speakerLabels', lang: 'language', link: 'url', format: 'audioFormat' }

const squash = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '')

/**
 * The field of `fields` an unknown name most likely meant: the same name in
 * another case or spelling (speaker_labels, SpeakerLabels), or an alias,
 * also with the transcript prefix /import's transcript fields have
 * (speaker_labels → transcriptSpeakerLabels). Undefined when none.
 */
export const didYouMean = (name: string, fields: readonly string[]): string | undefined => {
  const bySquash = new Map(fields.map((field) => [squash(field), field]))
  const target = ALIASES[squash(name)] ?? name
  return bySquash.get(squash(target)) ?? bySquash.get(squash(`transcript${target}`))
}
