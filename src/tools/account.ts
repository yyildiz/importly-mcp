import { DASHBOARD_URL } from '../client.js'
import { READ_ONLY, type ToolDef } from './types.js'
import { formatMoney } from '../prices.js'

export const accountTools: ToolDef[] = [
  {
    name: 'check_balance',
    title: 'Check credit balance',
    annotations: READ_ONLY,
    description:
      'Check the remaining Importly credit balance for the configured API key. ' +
      'Use this to diagnose failed jobs (insufficient credits) or as a pre-flight check before large imports/transcriptions.',
    inputSchema: {},
    handler: async (_args, api) => {
      const data = await api.request('/balance') as { balance?: number, currency?: string }
      const balance = typeof data.balance === 'number' ? data.balance : 0
      return `Importly credit balance: ${formatMoney(balance)} ${data.currency || 'USD'}. Top up at ${DASHBOARD_URL}`
    }
  }
]
