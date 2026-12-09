# Client & Agent Harness Setup Guide

Quick-start guides for connecting `attio-mcp` to local coding agents, open-source agent harnesses, desktop IDEs, and cloud personal assistants.

- **Local clients** run `npx -y attio-mcp` on your machine using an [Attio API key](https://app.attio.com/settings/api).
- **Cloud / personal agents** (Grok Bot, Meta Muse, Instinct, Claude web/mobile, ChatGPT) cannot reach `localhost` — deploy the [Cloudflare Worker](../../examples/cloudflare-mcp-server/README.md) once to get a public HTTPS URL (`https://<your-worker>/mcp`) with Attio OAuth sign-in.

> **Tip:** By default `attio-mcp` loads only the **28 everyday `core` tools** (~5.7K prompt tokens). Pass `MCP_TOOLSETS=core,meetings,comms` (or `all`) when you want meetings, call transcripts, email/threads, admin, or batch tools.

---

## Terminal & Coding Agents

### Claude Code

```bash
claude mcp add attio -e ATTIO_API_KEY=your_api_key_here -- npx -y attio-mcp
```

With extra toolsets:

```bash
claude mcp add attio \
  -e ATTIO_API_KEY=your_api_key_here \
  -e MCP_TOOLSETS=core,meetings,comms \
  -- npx -y attio-mcp
```

Remote (Cloudflare Worker):

```bash
claude mcp add --transport http attio https://<your-worker>/mcp
```

### Codex CLI

```bash
codex mcp add attio --env ATTIO_API_KEY=your_api_key_here -- npx -y attio-mcp
```

### Grok Build

**Local (stdio)** — add to `~/.grok/config.toml`:

```toml
[mcp_servers.attio]
command = "npx"
args = ["-y", "attio-mcp"]
env = { ATTIO_API_KEY = "your_api_key_here" }
```

**Remote (Cloudflare Worker):**

```bash
grok mcp add --transport http attio https://<your-worker>/mcp
```

In a Grok Build session, open `/mcps`, select `attio`, and press `i` to sign in. Run `grok mcp doctor attio` to verify connectivity.

### OpenClaw

**Local (stdio):**

```bash
openclaw mcp add attio \
  --command npx \
  --arg -y \
  --arg attio-mcp \
  --env ATTIO_API_KEY=your_api_key_here
openclaw mcp doctor attio --probe
```

**Remote (Cloudflare Worker with OAuth):**

```bash
openclaw mcp add attio \
  --url https://<your-worker>/mcp \
  --transport streamable-http \
  --auth oauth
openclaw mcp login attio
openclaw mcp doctor attio --probe
```

*(You can also add it in the OpenClaw Control UI under **Settings → MCP → Add server**.)*

### Hermes Agent

**Local (stdio)** — add under `mcp_servers` in `~/.hermes/config.yaml`:

```yaml
mcp_servers:
  attio:
    command: npx
    args: ["-y", "attio-mcp"]
    env:
      ATTIO_API_KEY: "your_api_key_here"
```

**Remote (Cloudflare Worker with OAuth):**

```bash
hermes mcp add attio --url https://<your-worker>/mcp --auth oauth
hermes mcp login attio
hermes mcp test attio
```

In an already-running Hermes session, run `/reload-mcp` after editing `~/.hermes/config.yaml`.

---

## Desktop & IDE Clients

### VS Code

Click the one-click badge in the [README](../../README.md#quick-start), or add to `.vscode/mcp.json`:

```json
{
  "servers": {
    "attio": {
      "command": "npx",
      "args": ["-y", "attio-mcp"],
      "env": {
        "ATTIO_API_KEY": "${input:attio-api-key}"
      }
    }
  }
}
```

### Cursor, Claude Desktop & Windsurf

Add to your client's MCP config:

- **Cursor:** `~/.cursor/mcp.json`
- **Claude Desktop:**
  - macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
  - Linux: `~/.config/Claude/claude_desktop_config.json`
  - Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- **Windsurf:** `~/.codeium/windsurf/mcp_config.json`

```json
{
  "mcpServers": {
    "attio": {
      "command": "npx",
      "args": ["-y", "attio-mcp"],
      "env": {
        "ATTIO_API_KEY": "your_api_key_here"
      }
    }
  }
}
```

Restart the app after saving.

### T3 Code

Open **Settings → Tools → Add server**:

- **Local (`Command` tab):**
  - **Name:** `attio`
  - **Command:** `npx`
  - **Arguments (one per line):** `-y` then `attio-mcp`
  - **Environment variables:** `ATTIO_API_KEY` = `${ATTIO_API_KEY}`
- **Remote (`URL` tab):**
  - **Name:** `attio`
  - **URL:** `https://<your-worker>/mcp` (signs in via OAuth automatically)

---

## Cloud & Personal AI Agents

Cloud agents run in the provider's cloud, so they connect to your self-hosted [Cloudflare Worker](../../examples/cloudflare-mcp-server/README.md) (`https://<your-worker>/mcp`) over HTTPS + OAuth 2.1.

### Grok Bot

Grok Bot supports custom connectors via chat or the **Connect apps** menu:

1. In a Grok Bot chat, send:
   ```text
   Add a custom MCP server called Attio at https://<your-worker>/mcp
   ```
   *(Or open **Connect apps → Add a custom connector** and paste `https://<your-worker>/mcp`.)*
2. Confirm the server name and URL when prompted.
3. Click the OAuth sign-in card and authorize Attio.

### Meta Muse

Muse creates custom connectors directly in chat:

1. Open a new chat in the Muse app (or `muse.ai`) and send:
   ```text
   Create a Custom Connector for a remote MCP server, then connect to it:
   - Name: Attio
   - Transport: remote streamable HTTP
   - URL: https://<your-worker>/mcp
   - Auth: OAuth (sign in when prompted, there is no API key)
   Save it as a reusable skill.
   ```
2. Open the sign-in link Muse returns and authorize your Attio workspace.

### Instinct

Instinct lives in your messages (no settings screen) and connects to remote MCP servers over OAuth:

1. Message Instinct:
   ```text
   Connect to my remote MCP server at https://<your-worker>/mcp using OAuth.
   ```
2. Open the approval link Instinct sends you and authorize Attio.
3. Copy the final callback URL from your browser address bar and paste it back to Instinct to finish pairing.

### Claude Web / Mobile

1. Open **Settings → Connectors → Add custom connector**.
2. Enter your Worker URL: `https://<your-worker>/mcp`.
3. Complete Attio OAuth sign-in.

### ChatGPT (Pro / Plus Developer Mode)

Enable Developer Mode and add `https://<your-worker>/mcp` as a custom MCP server. See [docs/chatgpt-developer-mode.md](../chatgpt-developer-mode.md) for the approval flow and search-only connector mode (`ATTIO_MCP_TOOL_MODE=search`).
