// Every price the API charges, in dollars. Mirrors the hosted server
// (import-dev workers/src/services/prices.ts); update both together.
export const PRICES = {
  dollarsPerMb: 0.002,              // downloads, on ingress bytes, ceil to whole MB (~$2.05/GB)
  minimumImport: 0.01,
  metadataCall: 0.003,              // full and basic metadata
  priceCheck: 0.003,                // an import turned down up front for maxCostDollars (#203)
  collectionPage: 0.003,            // one page of a collection's items, POST /collection (#506)
  captionTranscript: 0.003,         // the video's own captions
  houseTranscriptionPerMinute: 0.01, // provider "importly"
  minimumTranscription: 0.01
} as const

const atLeastACent = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 3
})

const belowACent = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumSignificantDigits: 3
})

// Balances hold 6 decimals; anything finer is float noise.
const roundToBalanceScale = (amount: number) => Math.round(amount * 1e6) / 1e6

/** "$3.00", "$2.997", "$0.003", "$0.0005". */
export const formatMoney = (amount: number): string => {
  const rounded = Number.isFinite(amount) ? roundToBalanceScale(amount) : 0
  if (rounded === 0) return atLeastACent.format(0)
  return Math.abs(rounded) < 0.01 ? belowACent.format(rounded) : atLeastACent.format(rounded)
}
