# VisuHive-Studio MCP Plugin (`@visuhive/studio-mcp`)

This package exposes **VisuHive-Studio** team collaboration and workspace file browsing/reading capabilities as a `studio`-namespace plugin for the `visuhive-mcp` Streamable HTTP MCP gateway.

It uses **zero third-party runtime dependencies** beyond the `visuhive-mcp` peer SDK (Node.js `>= 24` built-ins only).

> **Connecting AI Chat Sessions (Google Gemini Tutorial)**: For a step-by-step illustrated user guide on linking the Studio MCP endpoint in Google Gemini (`@connector` mounting, recommended `Carbon` model, and read-only permission setup), see **[../docs/GEMINI-MCP-GUIDE.md](../docs/GEMINI-MCP-GUIDE.md)**.

---

## Architecture

- **`mcp/studio-client.mjs`** — Dual-mode HTTP/HTTPS client (`createStudioClient`, `loadStudioClientConfig`):
  - **Portal Bridge mode**: Connects via a same-origin portal reverse proxy (`STUDIO_PORTAL_URL` + `STUDIO_PORTAL_PREFIX` -> `/collab` and `/files`) with TLS CA pinning (`rejectUnauthorized: true`, `ca`, `servername`), custom bridge authentication header, strict `Origin` header, and explicit `Content-Length` on non-`GET`/`HEAD` requests (never `Transfer-Encoding: chunked`).
  - **Local Direct mode**: Connects directly to `STUDIO_COLLAB_ORIGIN` and/or `STUDIO_FILES_ORIGIN` (ideal for local development and tests).
  - **Ephemeral Collab SSE protocol**: Opens `GET /events` -> reads `welcome(clientId)` -> `POST /send` (`hello`) -> receives room `welcome` snapshot (`boards`, `peers`, `locations`, `history`) -> optional `POST /send` (`local:chat`) -> destroys SSE stream immediately in `finally` so no ghost peers remain online.
  - **Safe Files API**: Uses `GET /api/list` (`X-Desktop-Files: 1`) with path traversal blocking, and `GET /dl?p=<rel>` with `Range` + streaming download cap (`1 MiB`), immediate NUL-byte binary rejection, 1-based line formatting, and a strict `64 KiB` (`65536` UTF-8 bytes) output cap with continuation `start_line` hints.
- **`mcp/studio-tools.mjs`** — Defines the 4 MCP tools via `defineTool` and maps operational failures to `ToolError`.
- **`mcp/index.mjs`** — Exports `createStudioPlugin`, `createStudioClient`, `loadStudioClientConfig`, and `createStudioTools`.

---

## Security & Account Allowlist (Fail-Closed)

Studio tools are **fail-closed by default**:

- `STUDIO_ALLOWED_ACCOUNTS` (or `options.allowedAccounts`) must explicitly list authorized account IDs (e.g. `acc_studio_example_1`).
- If the allowlist is empty, or if `ctx.auth?.account?.id` is not in the allowlist, every `studio_*` tool returns `isVisible(ctx) === false` — unauthorized accounts cannot see Studio tools in `tools/list`, receive no Studio `instructions`, and are rejected (`-32602`) on direct `tools/call`.
- If no upstream endpoints (`STUDIO_PORTAL_URL`, `STUDIO_COLLAB_ORIGIN`, `STUDIO_FILES_ORIGIN`) are configured and no `client` is injected, `createStudioPlugin()` initializes cleanly without crashing the gateway and hides unconfigured tools.

---

## Environment Variables

| Variable | Mode | Default | Description |
| --- | --- | --- | --- |
| `STUDIO_ALLOWED_ACCOUNTS` | Required | *(empty — all denied)* | Comma-separated allowlist of account IDs permitted to access Studio tools (e.g. `acc_studio_example_1,acc_studio_example_2`). |
| `STUDIO_PORTAL_URL` | Portal | *(empty)* | Base URL of the portal proxy (e.g. `https://127.0.0.1:2225`). Derives `<prefix>/collab` and `<prefix>/files`. |
| `STUDIO_PORTAL_PREFIX` | Portal | `""` | Optional portal mount prefix (e.g. `/workspace`). |
| `STUDIO_PORTAL_CA_FILE` | Portal TLS | *(empty)* | Path to PEM CA certificate pinned for TLS verification (`rejectUnauthorized: true`). |
| `STUDIO_PORTAL_SERVERNAME` | Portal TLS | *(empty)* | TLS SNI / certificate hostname to verify (e.g. `portal.example.test`). |
| `STUDIO_PORTAL_ORIGIN` | Portal | *(derived)* | Explicit `Origin` header sent on requests (e.g. `https://portal.example.test`). |
| `STUDIO_BRIDGE_HEADER` | Portal | *(empty)* | Custom bridge authentication header name (e.g. `X-Studio-Bridge`). Must be paired with secret. |
| `STUDIO_BRIDGE_SECRET_FILE` | Portal | *(empty)* | Path to file containing the bridge secret (trimmed on load). |
| `STUDIO_COLLAB_ORIGIN` | Direct | *(empty)* | Direct base URL for `server/collab-server.mjs` (e.g. `http://127.0.0.1:20048`). |
| `STUDIO_FILES_ORIGIN` | Direct | *(empty)* | Direct base URL for the `desktop-files` API (e.g. `http://127.0.0.1:20049`). |
| `STUDIO_TIMEOUT_MS` | Common | `10000` | Per-request / SSE session timeout in milliseconds. |
| `STUDIO_SENDER_LABEL` | Common | `MCP` | Default display name used by the client when `sender_label` is not overridden. |

---

## Tools

| Tool Name | Mode | Annotations | Description |
| --- | --- | --- | --- |
| `studio_collab_snapshot` | `read` | `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true` | Snapshot of online members, current `session`/`files` locations, available channels, and recent channel messages (optional `channel`, `limit` 1..100, default 30). |
| `studio_collab_post` | `write-additive` | `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false` | Post a message to a collaboration channel (`channel` default `"public/lobby"`, required `text` max 2000 chars, optional `sender_label` default `"MCP Assistant"`). |
| `studio_files_list` | `read` | `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true` | List files and directories under a relative workspace path (`path`, `show_hidden`). |
| `studio_files_read` | `read` | `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true` | Read a text/source file with 1-based line numbers (`path`, `start_line`, `end_line`), capped at 64 KiB UTF-8 output with continuation `start_line` hints and NUL-byte binary rejection. |

---

## Mounting in `visuhive-mcp`

```js
import http from 'node:http'
import { createMcpGateway, createStaticTokenResolver } from 'visuhive-mcp'
import { createStudioPlugin } from '@visuhive/studio-mcp'

const gateway = createMcpGateway({
  resolver: createStaticTokenResolver({
    staticToken: 'sec_example_local_token_123456',
    accountId: 'acc_studio_example_1',
    accountName: 'Example Studio Member',
  }),
  plugins: [
    createStudioPlugin(process.env),
  ],
})

http.createServer(gateway).listen(3000, '127.0.0.1')
```

---

## Local Testing

From the repository root (with `visuhive-mcp` linked under `mcp/node_modules/visuhive-mcp`):

```bash
node --test mcp/test/*.test.mjs
```
