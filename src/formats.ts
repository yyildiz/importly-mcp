// Audio formats /import accepts. Mirrors the hosted server
// (import-dev workers/src/helpers/format-validator.ts).
export const AUDIO_FORMATS = ['original', 'mp3', 'm4a', 'opus', 'wav', 'flac'] as const
export type AudioFormat = typeof AUDIO_FORMATS[number]
