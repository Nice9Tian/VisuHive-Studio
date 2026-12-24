# Portal Integration Guide

This document defines the deployment and reverse-proxy contract for hosting **VisuHive-Studio** behind a same-origin portal at `<portal-origin><portal-prefix>/`.

> All paths, headers, environment variables, and behaviors below match the implementation in `src/config.js`, `src/shell/shell.js`, `src/opencode/bridge.js`, `src/overlay/files/remote-fs.js`, `src/overlay/core/transport.js`, `server/collab-server.mjs`, and `vite.config.js`.

---

## 1. Overview & Architecture

VisuHive-Studio is built as a static SPA (`dist/`, Vite `base: './'`) that unifies three workspace tools and a shared collaboration overlay under a **single same-origin portal**:

- **Workspace App Shell** (`src/shell/shell.js`): global top bar, flat/rail sidebar, right tool rail, and responsive mobile navigation.
- **OpenCode 2.4.4** (`src/opencode/bridge.js`): embedded in a same-origin `<iframe>` with REST + iframe `postMessage` session synchronization and live DOM coordinate bridging (`src/overlay/core/adapter.js`).
- **PromptCut Visual Editor** (`src/shell/shell.js`): embedded in a same-origin `<iframe>` bridged over strict `postMessage` (`e.origin === location.origin && e.source === pcFrame.contentWindow`).
- **Shared Collaboration Overlay** (`src/overlay/`): Shadow DOM (`<yj-overlay>`) hosting the Files panel (`desktop-files` API via `src/overlay/files/remote-fs.js`), real-time presence, viewport eyes, shared cursors, and team chat (`src/overlay/core/transport.js` → `server/collab-server.mjs`).

### Live Mode vs. Mock Preview Mode

- **Production Live Mode (default)**: When served without mock/demo query parameters, `config.mock` is `false`. Studio connects to live same-origin backends (`opencodeBase`, `filesBase`, `promptcutBase`, `collabBase`). Any unavailable backend degrades gracefully without crashing the shell.
- **Mock Preview Mode (`?mock=1`)**: Opening `<portal-origin><portal-prefix>/?mock=1` (or passing demo query parameters such as `?demo=1`, `?demo=collapsed`, `?t=19`, `?speed=2`, `?paused`) sets `config.mock = true`, mounting the offline OpenCode replica (`src/replica/`), in-memory fake filesystem (`src/overlay/files/fakefs.js`), and scripted demo timeline (`src/demo/`). Explicit `?mock=0` forces live mode even if demo params or global mock flags are present.

---

## 2. Static Build & Runtime Config Injection

### Building and Installing `dist/`

Build the static bundle cleanly and install it into a **root-owned, read-only** directory served by the portal:

```bash
npm ci
npx vite build
```

Install permissions recommendation:

- Owner: `root:root`
- Directories: `0755`, files: `0644`
- Never allow account/service processes to write into the served `dist/` directory.

Because `vite.config.js` builds with `base: './'`, the same `dist/` bundle works whether mounted at `/`, `<portal-prefix>/`, or `<portal-prefix>/studio/`.

### Runtime Config Resolution (`src/config.js`)

At startup, `resolveRuntimeConfig()` computes:

```js
{
  portalBase,     // '' | '<portal-prefix>' (no trailing slash)
  opencodeBase,   // `${portalBase}/opencode`
  filesBase,      // `${portalBase}/files`
  promptcutBase,  // `${portalBase}/promptcut/` (always trailing slash)
  collabBase,     // `${portalBase}/collab`
  mock,           // boolean (false by default)
}
```

Configuration is merged from **lowest to highest priority**:

1. **Auto-derived defaults from `location.pathname`** (and optional `<meta name="visuhive-portal-base" content="<portal-prefix>">`):
   - Document filenames (`/*.html`, `/*.htm`) and trailing slashes are stripped.
   - If the resulting path ends with `/studio`, `/studio` is stripped to derive the parent `portalBase`.
   - Examples:
     - Mounted at `/` or `/studio/` → `portalBase = ''`, `opencodeBase = '/opencode'`, `filesBase = '/files'`, `promptcutBase = '/promptcut/'`, `collabBase = '/collab'`.
     - Mounted at `<portal-prefix>/` or `<portal-prefix>/studio/` (e.g. `/workspace/` or `/workspace/studio/`) → `portalBase = '<portal-prefix>'`, `opencodeBase = '<portal-prefix>/opencode'`, `filesBase = '<portal-prefix>/files'`, `promptcutBase = '<portal-prefix>/promptcut/'`, `collabBase = '<portal-prefix>/collab'`.
2. **Optional portal global `window.__VISUHIVE_STUDIO_CONFIG__`**:
   - May be injected by loading a portal-served script before `main.js` (e.g. `<script src="<portal-prefix>/studio-config.js"></script>`):
     ```js
     window.__VISUHIVE_STUDIO_CONFIG__ = {
       portalBase: '<portal-prefix>',
       opencodeBase: '<portal-prefix>/opencode',
       filesBase: '<portal-prefix>/files',
       promptcutBase: '<portal-prefix>/promptcut/',
       collabBase: '<portal-prefix>/collab',
       mock: false,
     }
     ```
   - Every path field is validated by `normalizeSameOriginPath()`: accepts safe relative paths (`/...`, `./...`) or explicitly same-origin `http(s)://` URLs; rejects `javascript:`, `data:`, cross-origin URLs, protocol-relative URLs (`//...`), backslashes, query/hash fragments, and `..` path traversal (including percent-encoded `%2e%2e`).
3. **URL query parameter overrides (highest priority)**:
   - `?mock=1|0`, `?opencode=<path>`, `?files=<path>`, `?promptcut=<path>`, `?collab=<path>`.
   - Query path overrides must start with `/` or `./` (absolute `http(s)://` URLs are rejected in query params). Invalid values safely fall back to the lower-priority valid value.

---

## 3. Portal Reverse-Proxy Routes

All upstreams must be exposed under the same origin (`<portal-origin>`) so same-origin `<iframe>` DOM bridging, cookies/auth, `postMessage`, `EventSource`, and `WebSocket` connections work without CORS relaxation.

> **HTTP/2 strongly recommended on `<portal-origin>`**: Each open Studio tab keeps at least one SSE stream (`/opencode/api/event`, plus `/collab/events` if WebSocket upgrades are unavailable). Serving `<portal-origin>` over HTTP/2 (`listen 443 ssl http2;` in nginx) multiplexes SSE and API requests over one TCP connection and prevents hitting the browser's 6-connection-per-origin HTTP/1.1 pool limit when opening multiple tabs.

| Service | External Route(s) | Upstream Target | Methods / Protocols | Required Headers & Proxy Behavior | CSP / Security Notes |
| --- | --- | --- | --- | --- | --- |
| **Studio UI** | `<portal-prefix>/` or `<portal-prefix>/studio/` | Static root-owned `dist/` | `GET`, `HEAD` | Standard static caching (`immutable` for `assets/*`, `no-cache` for `index.html`) | Apply strict `PAGE_CSP` (see below); `X-Content-Type-Options: nosniff` |
| **OpenCode 2.4.4** | `<portal-prefix>/opencode/`<br>`<portal-prefix>/opencode/api/session`<br>`<portal-prefix>/opencode/api/location`<br>`<portal-prefix>/opencode/api/project`<br>`<portal-prefix>/opencode/api/event` | `http://127.0.0.1:<account-opencode-port>` | `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, SSE (`/api/event`), WebSocket upgrade (terminal/LSP) | Inject upstream Basic Auth server-side; disable proxy buffering for `/api/event` (`X-Accel-Buffering: no`); pass `Upgrade`/`Connection` headers for WS | **Must** set `frame-ancestors 'self'` (not `'none'`) on OpenCode HTML so Studio's same-origin `<iframe>` can mount it; keep `connect-src 'self' data: blob:` and `X-Content-Type-Options: nosniff` |
| **Files API (`desktop-files`)** | `<portal-prefix>/files/api/*`<br>`<portal-prefix>/files/view`<br>`<portal-prefix>/files/dl`<br>`<portal-prefix>/files/zip` | Account `desktop-files` daemon | `GET`, `POST`, `PUT`, `DELETE` | Enforce `X-Desktop-Files: 1` on `/api/*`; allow chunked upload body `>= 8 MiB` (client uses 8 MiB chunks to stay well under an 80 MiB proxy cap); preserve `Range` / `Content-Range` for `/view` | Inert responses: `X-Content-Type-Options: nosniff`, `sandbox` CSP, safe inline MIME whitelist for `/view` (images/audio/video/PDF/UTF-8 text only—never active HTML/JS/SVG), `Content-Disposition: attachment` for `/dl` & `/zip` |
| **Collaboration Server** | `<portal-prefix>/collab/ws`<br>`<portal-prefix>/collab/events`<br>`<portal-prefix>/collab/send`<br>`<portal-prefix>/collab/state`<br>`<portal-prefix>/collab/healthz` | `server/collab-server.mjs` (TCP `127.0.0.1:<collab-port>` or Unix socket) | `GET` + RFC 6455 WS upgrade (`/ws`), `GET` SSE (`/events`), `POST` JSON max 16 KiB (`/send`), `GET` (`/state`, `/healthz`) | Pass `Upgrade`/`Connection` for `/ws`; flush SSE chunks immediately (`X-Accel-Buffering: no`, long read timeout); forward `Origin` header; either strip `<portal-prefix>/collab` or set `COLLAB_PREFIX` | Validate `Origin` via `COLLAB_ALLOWED_ORIGIN=<portal-origin>`; server emits `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox; default-src 'none'; frame-ancestors 'none'` |
| **PromptCut Visual Editor** | `<portal-prefix>/promptcut/`<br>Companion paths: `/api`, `/docservice` (WS), `/@media`, `/catalog`, `/@cards-dom` | `http://127.0.0.1:<promptcut-port>` | `GET`, `POST`, `PUT`, `DELETE`, WebSocket (`/promptcut/`, `/docservice`) | Preserve `Host` matching `Origin` (`changeOrigin: false`) for PromptCut API guard checks; forward WS upgrades | **Must** set `frame-ancestors 'self'` on PromptCut HTML; Studio embeds with `?editor&embed=yj-studio&chrome=host&skin=studio&rail=right&theme=<light\|dark>` and verifies `e.origin === location.origin && e.source === pcFrame.contentWindow` |

### Exact `PAGE_CSP` for Studio UI (`index.html`)

Recommended Content-Security-Policy for the Studio shell page:

```text
default-src 'self';
script-src 'self';
style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:;
media-src 'self' blob:;
font-src 'self' data:;
connect-src 'self' ws: wss:;
frame-src 'self';
object-src 'none';
base-uri 'self';
form-action 'self';
frame-ancestors 'self';
```

Why each directive is needed (grounded in the codebase):

- `style-src 'self' 'unsafe-inline'`: required because `<yj-overlay>` dynamically injects module `<style>` elements into its Shadow DOM (`src/overlay/core/host.js`, `src/overlay/ui/windows.js`) and sets per-collaborator CSS color variables / inline positioning via `style="..."` (`src/shell/shell.js`, `src/overlay/cursors/cursors.js`, `src/overlay/eyes/eyes.js`).
- `script-src 'self'`: no `'unsafe-inline'` or `'unsafe-eval'` is needed. Prefer `<meta name="visuhive-portal-base">` or an external same-origin `<script src="...">` to supply `window.__VISUHIVE_STUDIO_CONFIG__`.
- `frame-src 'self'`: required for the same-origin OpenCode (`<iframe class="yj-oc-frame">`) and PromptCut (`<iframe class="yj-pc-frame">`) views.
- `img-src 'self' data: blob:`: required for the inline SVG favicon in `index.html` and image previews fetched from `{filesBase}/view?p=...`.
- `media-src 'self' blob:`: required for audio and video previews in the Files panel (`{filesBase}/view?p=...`).
- `connect-src 'self' ws: wss:`: required for same-origin REST, SSE (`EventSource`), and WebSocket connections to OpenCode, Files, and Collab. (Restrict `ws: wss:` to `wss://<portal-host>` when serving exclusively over HTTPS.)
- `object-src 'none'`: PDF previews open in a new tab with `rel="noopener noreferrer"` rather than `<object>`/`<embed>`.

### OpenCode 2.4.4 Endpoint Details

- `GET <portal-prefix>/opencode/api/session`: returns JSON array of sessions (`id`, `title`, `directory`, `time: { created, updated }` or `updatedAt`). When OpenCode is stopped, a `503` JSON response `{ "error": "..." }` displays a non-blocking offline banner with **重试连接** and **在新标签打开** actions.
- `POST <portal-prefix>/opencode/api/session`: creates a new session and navigates the iframe to it.
- `GET <portal-prefix>/opencode/api/location` / `GET <portal-prefix>/opencode/api/project`: optional worktree discovery (404 is tolerated gracefully; falls back to session `directory`).
- `GET <portal-prefix>/opencode/api/event`: SSE stream consumed by the embedded OpenCode iframe. To avoid doubling per-tab SSE connections, the Studio host shell (`src/opencode/bridge.js`) does **not** open a second `EventSource` to `/api/event`; instead, the Route A embed patch forwards session lifecycle events to the parent shell via same-origin `postMessage({ type: 'yj-studio:session-event', eventType })`, while stock OpenCode falls back cleanly to 10-second polling while the tab is visible.

### OpenCode Native Embed & Studio Skin (`opencode-embed/`)

VisuHive-Studio embeds OpenCode with `?embed=yj-studio&skin=studio&theme=<light|dark>` (while the **在新标签打开** action opens clean `<portal-prefix>/opencode/` without embed parameters) and synchronizes live theme changes via same-origin `postMessage({ type: 'yj-studio:theme', theme })`.

- **Reproducible build**: Run `./opencode-embed/build.sh` to clone the pinned upstream tag (`opencode-embed/VERSION`), apply `opencode-embed/patches/0001-embed-yj-studio-skin.patch`, build `@opencode/app` into `opencode-embed/dist/`, and verify portal rewrite compatibility (`/_assets/`, base-path rewrite, DOMPurify `beforeSanitizeAttributes` hook, and service-worker strip).
- **Graceful fallback**: When the patched OpenCode web bundle is deployed, it sets `<html data-embed="yj-studio" data-skin="studio">` and natively unmounts redundant IDE chrome/hotkeys; `src/opencode/bridge.js` detects `data-embed="yj-studio"` and skips its fallback CSS/keydown injection. Against stock OpenCode 2.4.4, the bridge keeps its fallback chrome cleanup automatically.
- **Owner deployment**: Install the built `opencode-embed/dist/` as a root-owned, read-only directory (`root:root`, `0755`/`0644`) and point the portal's static OpenCode web server (`ocweb`) at it; no portal proxy rewrite changes are needed. See `opencode-embed/README.md` for rebase instructions.

### Files API (`desktop-files`) Endpoint Details

All `/api/*` calls include `X-Desktop-Files: 1` and `credentials: 'same-origin'`:

- Listing & metadata: `GET /api/info`, `GET /api/list?path=<rel>&hidden=0|1`
- Mutations: `POST /api/mkdir`, `POST /api/rename`, `POST /api/delete`
- Chunked uploads (8 MiB chunks, 409 offset resync): `POST /api/upload`, `PUT /api/upload/<id>?offset=<n>`, `DELETE /api/upload/<id>`
- Trash: `GET /api/trash`, `POST /api/trash/restore`, `POST /api/trash/purge`
- Content endpoints: `GET /view?p=<rel>` (supports `Range: bytes=0-131071` for 128 KiB text preview cap), `GET /dl?p=<rel>`, `GET /zip?dir=<rel>&n=<name>...`

---

## 4. Collaboration Server (`server/collab-server.mjs`)

`server/collab-server.mjs` is a zero-dependency Node 24 server (`npm run collab`) implementing RFC 6455 WebSocket (`/ws`), SSE + POST fallback (`/events`, `/send`), room snapshot (`/state`), and health check (`/healthz`).

### Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `COLLAB_HOST` | `127.0.0.1` | TCP bind address (ignored when `COLLAB_SOCKET` is set). Keep bound to loopback. |
| `COLLAB_PORT` | `20048` | TCP listening port (ignored when `COLLAB_SOCKET` is set). |
| `COLLAB_SOCKET` | *(empty)* | Optional Unix domain socket path (e.g. `/run/visuhive-collab/collab.sock`). When set, listens on the socket instead of TCP. |
| `COLLAB_PREFIX` | *(empty)* | Optional URL path prefix stripped before routing (e.g. `<portal-prefix>/collab`). Leave empty if the portal strips the prefix before forwarding. |
| `COLLAB_ALLOWED_ORIGIN` | *(empty)* | Allowed browser `Origin` value(s), comma-separated (e.g. `<portal-origin>`). When empty, falls back to matching `Origin` host against `Host` / `X-Forwarded-Host`. Always set explicitly in production. |
| `COLLAB_MAX_HISTORY` | `200` | Maximum retained messages per channel/DM ring buffer in memory. |

### Hardened `systemd` Unit Template

Create a dedicated unprivileged system user (e.g. `<service-user>`) with no login shell and no access to user home directories.

`/etc/systemd/system/visuhive-collab.service`:

```ini
[Unit]
Description=VisuHive-Studio Collaboration Server
After=network.target

[Service]
Type=simple
User=<service-user>
Group=<service-user>
WorkingDirectory=/opt/visuhive-studio
ExecStart=/usr/bin/node /opt/visuhive-studio/server/collab-server.mjs
Restart=on-failure
RestartSec=2s

# Network & runtime configuration
Environment=NODE_ENV=production
Environment=COLLAB_HOST=127.0.0.1
Environment=COLLAB_PORT=<collab-port>
# Or use a Unix domain socket under RuntimeDirectory:
# RuntimeDirectory=visuhive-collab
# RuntimeDirectoryMode=0750
# Environment=COLLAB_SOCKET=/run/visuhive-collab/collab.sock
Environment=COLLAB_PREFIX=
Environment=COLLAB_ALLOWED_ORIGIN=<portal-origin>
Environment=COLLAB_MAX_HISTORY=200

# Hardening
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
LockPersonality=true
RestrictRealtime=true
CapabilityBoundingSet=
AmbientCapabilities=
RestrictAddressFamilies=AF_UNIX AF_INET
MemoryMax=256M
TasksMax=64

[Install]
WantedBy=multi-user.target
```

If using a Unix domain socket (`COLLAB_SOCKET`), grant the portal proxy group read/write access to `/run/visuhive-collab/collab.sock` (via `Group=<portal-proxy-group>` and `UMask=0007`) or use socket activation via a companion `.socket` unit:

```ini
# /etc/systemd/system/visuhive-collab.socket (optional socket-directory setup)
# Note: server/collab-server.mjs binds COLLAB_SOCKET directly; use RuntimeDirectory=visuhive-collab
# and UMask=0007 in the .service unit when proxying over a Unix socket.
```

Verify liveness after starting:

```bash
curl -fsS http://127.0.0.1:<collab-port>/healthz
# -> {"ok":true,"peers":0}
```

---

## 5. Same-Origin Security Checklist

Before exposing VisuHive-Studio through the host portal, verify every item:

- [ ] **Root-owned static assets**: `dist/` and `server/collab-server.mjs` are owned by `root:root` and read-only to all application/account processes.
- [ ] **Inert responses from user/account processes**: Proxied responses from `desktop-files` (`/dl`, `/view`, `/zip`) and `collab-server` carry `X-Content-Type-Options: nosniff`, `sandbox` CSP where applicable, strip any upstream `Set-Cookie`, and never follow or forward untrusted `3xx` redirects to arbitrary origins.
- [ ] **Safe inline preview whitelist**: `/files/view` only serves known-safe media/text/PDF MIME types inline; user-uploaded `.html`, `.js`, and `.svg` files are never rendered as active same-origin documents.
- [ ] **Iframe framing policy**: OpenCode and PromptCut HTML responses set `Content-Security-Policy: ... frame-ancestors 'self'` (allowing only same-origin Studio embedding, blocking cross-origin clickjacking).
- [ ] **Strict `Origin` & header validation**:
  - `COLLAB_ALLOWED_ORIGIN` is explicitly set to `<portal-origin>`.
  - `desktop-files` rejects `/api/*` calls missing `X-Desktop-Files: 1` or from mismatched origins.
  - Studio's PromptCut `postMessage` listener enforces `e.origin === location.origin && e.source === pcFrame.contentWindow`.
- [ ] **Path & URL validation**: Runtime config paths pass through `normalizeSameOriginPath()` (no `javascript:`, cross-origin URLs, `//`, or `..` traversal).
- [ ] **Server-side credential isolation**: Any Basic Auth or internal tokens required by OpenCode or other local daemons are injected strictly by the portal proxy and never embedded in frontend bundles or query parameters.
- [ ] **Repository hygiene**: No real hostnames, tailnet names, Linux account names, domains/IPs, or secrets exist anywhere in code, tests, or documentation.
