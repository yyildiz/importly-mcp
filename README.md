# Importly MCP Server

Turn any video or audio link into **files, transcripts and metadata for your app**: YouTube, TikTok, X, podcasts, and 1000+ other sites. Your AI agent can build it in over MCP.

[Importly](https://www.importly.io/?utm_source=mcp&utm_medium=integration&utm_campaign=readme) is one API for your app. It keeps working on production servers where downloads usually get blocked, so you never deal with blocked requests, broken downloaders, or videos without captions. Connect this MCP server to your coding agent and ask it to add Importly to your app: it gets working code for your stack from `get_integration_guide`, writes the integration, and tests real calls with your API key. Your backend then uses the same key.

## Tools

| Tool | What it does |
| ---- | ------------ |
| `get_integration_guide` | Working code (Node, Next.js, Python, cURL) to build Importly into your app: key setup, webhooks, polling, errors. No credits used |
| `import_media` / `check_import` | Download media to hosted storage, get a direct link (optionally with a transcript) |
| `transcribe_media` / `check_transcription` | Transcript with timestamped segments, optionally with speaker labels |
| `get_metadata` / `check_metadata` | Full metadata (uploader, thumbnails, stats, download options) without downloading |
| `get_basic_metadata` / `check_basic_metadata` | Fast title/duration/thumbnail lookup |
| `list_collection_items` / `check_collection_items` | The items of a playlist, channel, profile, album or podcast feed, a page at a time |
| `check_balance` | Remaining credit balance |

Each media tool runs the same job as its REST endpoint, so what the agent sees in a test call is what your app gets. Jobs are async: submit tools return a `jobId`, check tools poll it. Responses tell the agent exactly what to do next.

`transcribe_media` usually returns the finished transcript in one call. It uses the video's own captions when it has them ($0.003) and AI speech-to-text when it has none ($0.01/min); `maxCostDollars` caps the charge on long media, and `speakerLabels` marks who said what.

## Setup (hosted, recommended)

Importly runs this server for you at **`https://mcp.importly.io/mcp`** (Streamable HTTP). Nothing to install.

### Claude.ai, ChatGPT, Claude Desktop

Add a **custom connector** with the URL `https://mcp.importly.io/mcp`, click **Connect**, and sign in to Importly (free to try, no card required). No API key needed.

### Coding agents (API key)

1. Get an API key at [importly.io](https://www.importly.io/?utm_source=mcp&utm_medium=integration&utm_campaign=readme) (free to try, no card required).
2. Add the server to your MCP client, sending the key as an `Authorization: Bearer` header:

#### Claude Code

```bash
claude mcp add --transport http importly https://mcp.importly.io/mcp --header "Authorization: Bearer your_key"
```

#### Cursor

```json
{
  "mcpServers": {
    "importly": {
      "url": "https://mcp.importly.io/mcp",
      "headers": { "Authorization": "Bearer your_key" }
    }
  }
}
```

#### Cline

Add to `cline_mcp_settings.json` (Cline needs `"type": "streamableHttp"`):

```json
{
  "mcpServers": {
    "importly": {
      "type": "streamableHttp",
      "url": "https://mcp.importly.io/mcp",
      "headers": { "Authorization": "Bearer your_key" }
    }
  }
}
```

Agents setting this up for you can follow [llms-install.md](llms-install.md). More clients (VS Code, Windsurf, …): [setup guide](https://www.importly.io/docs/integrations/mcp?utm_source=mcp&utm_medium=integration&utm_campaign=readme).

> **This npm package is no longer maintained.** The hosted server above runs the same tools and always has the latest version. The source here is kept for reference.

## Example prompts

- "Add import-from-URL to our upload form using Importly. Download the media server-side and save it like a normal upload." (the agent calls `get_integration_guide`, writes the code, and reads the same API key from your environment)
- "When a user adds a video link, use Importly to fetch its transcript and store it with timestamps."
- "Show a preview card (title, duration, thumbnail) when someone pastes a video URL, using Importly basic metadata."
- One-off jobs work too: "Transcribe this talk and summarize the key points: https://www.youtube.com/watch?v=…"

## Pricing

Pay per use, from credits. What typical tasks cost:

- A 10-minute 720p video downloaded: about **$0.15**
- A 10-minute podcast transcribed with AI: **$0.10**
- A transcript from the video's own captions, a metadata lookup, or a page of a playlist or channel: **$0.003**

AI speech-to-text is $0.01 per minute, all-in. Downloads are $2.05/GB. Minimum $0.01 per import or transcription. New accounts get **$3.00 in free credits, no card required**. See [pricing](https://www.importly.io/pricing?utm_source=mcp&utm_medium=integration&utm_campaign=readme).

## Docs & support

- [Setup guide](https://www.importly.io/docs/integrations/mcp?utm_source=mcp&utm_medium=integration&utm_campaign=readme)
- [API docs](https://www.importly.io/docs?utm_source=mcp&utm_medium=integration&utm_campaign=readme)
- support@importly.io

MIT licensed. The server is a thin wrapper over the [Importly API](https://www.importly.io/docs?utm_source=mcp&utm_medium=integration&utm_campaign=readme).
