#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { apiClient, setClientInfo } from './client.js'
import { buildMcpServer } from './server.js'

const server = buildMcpServer(apiClient)

server.server.oninitialized = () => {
  setClientInfo(server.server.getClientVersion()?.name)
}

const transport = new StdioServerTransport()
await server.connect(transport)
console.error('importly-mcp server running on stdio')
