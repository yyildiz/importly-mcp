# Installing the Importly MCP server

Instructions for an AI agent (Cline, Claude Code, Cursor, and others) setting up Importly for its user.

Importly turns any video or audio link (YouTube, TikTok, X, podcasts, and 1000+ other sites) into files, transcripts and metadata through one API. The MCP server is **hosted**: there is nothing to clone, build or install. Do not run `npm install`, `npx importly-mcp` or `node dist/index.js` from this repository; that package is no longer maintained.

- Server URL: `https://mcp.importly.io/mcp`
- Transport: Streamable HTTP
- Auth: an Importly API key sent as `Authorization: Bearer <key>`, or OAuth sign-in in clients that support it

## 1. Get the user's API key

Ask the user for their Importly API key. If they don't have one, send them to https://www.importly.io/dashboard/api-key to sign up and copy it (free to try, no card required). Never invent a key or commit it to their code.

## 2. Add the server

### Cline

Add this entry to the `mcpServers` object in `cline_mcp_settings.json`, keeping any servers already there. Replace `YOUR_IMPORTLY_API_KEY` with the user's key. `"type": "streamableHttp"` is required: without it, Cline uses the older SSE transport and the connection fails.

```json
{
  "mcpServers": {
    "importly": {
      "type": "streamableHttp",
      "url": "https://mcp.importly.io/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_IMPORTLY_API_KEY"
      },
      "disabled": false,
      "autoApprove": []
    }
  }
}
```

### Claude Code

```bash
claude mcp add --transport http importly https://mcp.importly.io/mcp --header "Authorization: Bearer YOUR_IMPORTLY_API_KEY"
```

### Cursor and other clients with a JSON config

```json
{
  "mcpServers": {
    "importly": {
      "url": "https://mcp.importly.io/mcp",
      "headers": { "Authorization": "Bearer YOUR_IMPORTLY_API_KEY" }
    }
  }
}
```

### Claude.ai, ChatGPT, Claude Desktop (OAuth, no key)

Add a custom connector with the URL `https://mcp.importly.io/mcp`, click **Connect**, and sign in to Importly. No header or key is needed.

## 3. Check that it works

Call the `check_balance` tool. It is free and returns the account's remaining credit, for example `Importly credit balance: $3.00 USD`. If it says the key was rejected (HTTP 401), the `Authorization` header is missing the `Bearer ` prefix or the key is wrong.

The server has 12 tools: `get_integration_guide`, `import_media` / `check_import`, `transcribe_media` / `check_transcription`, `get_metadata` / `check_metadata`, `get_basic_metadata` / `check_basic_metadata`, `list_collection_items` / `check_collection_items`, and `check_balance`.

## 4. Using it in the user's app

When the user wants media links handled in their app, call `get_integration_guide` with their stack (`node`, `nextjs`, `python` or `curl`) and use case (`import`, `transcribe` or `metadata`), write the server-side code it returns, and have their backend read the same key from an `IMPORTLY_API_KEY` environment variable. Keep the key server-side only.

Docs: https://www.importly.io/docs/integrations/mcp
