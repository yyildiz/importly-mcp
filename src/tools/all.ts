import { importTools } from './import.js'
import { metadataTools } from './metadata.js'
import { collectionTools } from './collection.js'
import { transcribeTools } from './transcribe.js'
import { accountTools } from './account.js'
import { guideTools } from './guide.js'
import type { ToolDef } from './types.js'

export const allTools: ToolDef[] = [
  ...importTools,
  ...metadataTools,
  ...collectionTools,
  ...transcribeTools,
  ...accountTools,
  ...guideTools
]
