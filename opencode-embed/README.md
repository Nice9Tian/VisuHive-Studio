# OpenCode Web Route A Embed Patch (`opencode-embed`)

This directory maintains a minimal, reproducible patch set against upstream OpenCode web (`@opencode/app`, pinned in `VERSION`) so VisuHive-Studio can embed OpenCode with native chrome stripping and the Studio light/dark palette via URL query parameters—while preserving stock standalone OpenCode when opened in a new tab without query parameters.

## Query Contract

VisuHive-Studio loads OpenCode in its same-origin iframe with:

```text
<opencode-base>/?embed=yj-studio&skin=studio&theme=<light|dark>
```

- **`embed=yj-studio`**:
  - Persisted on `<html data-embed="yj-studio">` during early preload (`oc-theme-preload.js`) and app boot (`src/runtime/embed.ts`) so internal SPA route transitions retain embed mode even if query parameters drop.
  - Unmounts redundant IDE chrome natively: top titlebar/tab bar, left vertical-tabs sidebar, collapsed sidebar toggle, session identity header/breadcrumb, mobile tabs/location bar, right workbench/review panel, and bottom terminal pane.
  - Disables keyboard shortcuts for unmounted panels (`Ctrl+Alt+R/T/P`, `` Ctrl+` ``, `Mod+B` / `Mod+Shift+B`, `Mod+Shift+F/O`, `Mod+Alt+W`).
  - Expands `[data-slot="session-chat-panel"]` to fill 100% width/height with flush edges.
  - Preserves all collaboration overlay DOM hooks required by `src/overlay/core/adapter.js` (`[data-component="session-turn"]`, `[data-slot="session-timeline-scroll"]`, `[data-slot="session-chat-panel"]`, `[data-component="dock-prompt"]`, `[data-component="session-dropzone"]`).
  - Signals `src/opencode/bridge.js` via `document.documentElement.dataset.embed === 'yj-studio'` to skip its fallback CSS injection and keydown blocker.
  - Forwards session lifecycle events (`session.created`, `session.updated`, `session.deleted`, `session.renamed`, `session.forked`, `session.moved`, `session.archived`, `session.unarchived`, `session.metadata.updated`) from OpenCode's existing `/api/event` stream to the same-origin parent shell via `postMessage({ type: 'yj-studio:session-event', eventType })`, eliminating the host shell's duplicate SSE connection.
  - Exposes an in-place SPA session navigation bridge (`EmbedNavigationBridge` in `packages/app/src/runtime/embed.ts`, mounted inside the Solid Router root in `packages/app/src/app.tsx`):
    - Posts `{ type: 'yj-studio:ready', routePrefix }` to `window.parent` (strictly `window.location.origin`) once mounted.
    - Listens for same-origin `{ type: 'yj-studio:navigate', sessionId }` messages, navigates in-place via `useNavigate()` to `/server/<encodedServerKey>/session/<sessionId>` (no full iframe reload), and replies with `{ type: 'yj-studio:navigated', sessionId, pathname }`.
- **Mobile / weak-network resilience**:
  - Consolidates Rolldown/Vite JS chunks (`vendor`, `session`, `app-core`) and disables CSS code-splitting (`cssCodeSplit: false`) in `packages/app/vite.config.ts` so initial + session load fires only a handful of asset requests (down from 190+) while keeping Shiki grammars, Office WASM, `ghostty-web`, non-en/zh locales, themes, and web workers lazy.
  - Increases SSE `/api/event` `connectTimeout` from 2s to 15s and replaces fixed 1s reconnects with jittered exponential backoff (1s -> 2s -> 4s -> 8s -> max 15s, reset on >=1s stable connection, `online`, or foreground resume) in `packages/client/src/solid/connection.ts`.
  - Handles `vite:preloadError` with `sessionStorage`-bounded recovery (`installPreloadErrorRecovery` in `packages/app/src/runtime/embed.ts`) so transient 500/network drops do not trap users on the crash screen.
  - Tunes `server-request-queue` (`packages/app/src/runtime/server/request-queue-machine.ts` and `client.tsx`) for high-RTT reverse-tunnel portal deployments: raises `REQUEST_STALL_MS` from `2_000` to `8_000` so cold-start bursts over 350–500 ms RTT links do not emit false-positive `[server-request-queue] server thrashing detected` warnings, while keeping `REQUEST_QUEUE_LIMIT = 4` on HTTP/1.1 and raising same-origin multiplexed HTTP/2 / HTTP/3 connections to `REQUEST_QUEUE_H2_LIMIT = 6` (`REQUEST_QUEUE_SLOW_LIMIT = 2` unchanged).
- **`skin=studio`**:
  - Persisted on `<html data-skin="studio">`.
  - Applies `studio-light` and `studio-dark` (`html[data-skin="studio"][data-color-scheme="dark"]`) CSS token overrides matching VisuHive-Studio's shell palette (`src/shell/shell.css`) and scrollbars.
- **`theme=<light|dark>` & live `postMessage` sync**:
  - Applied before first paint in `oc-theme-preload.js` to avoid FOUC.
  - Listens for same-origin `window` `message` events `{ type: 'yj-studio:theme', theme: 'light' | 'dark' }` (strictly verifying `event.origin === window.location.origin`) and updates OpenCode's `ThemeProvider` live.
- **Standalone new tab**: Opening `<opencode-base>/` without `embed`/`skin` parameters renders full unmodified OpenCode.

## Building Reproducibly

Prerequisites: `git`, `python3`, and `bun` (`>= 1.4.4`, matching `VERSION`).

```bash
./opencode-embed/build.sh
```

The script clones the pinned upstream tag into `opencode-embed/work/` (gitignored), verifies the commit SHA, applies `patches/0001-embed-yj-studio-skin.patch`, builds `packages/app`, copies the static output to `opencode-embed/dist/` (gitignored), and verifies compatibility with portal proxy rewrites (`/_assets/`, `BASE_RE`, `HOOK_RE`, `SW_RE`, `yj-studio:theme`, `yj-studio:session-event`, `yj-studio:navigate`, `vite:preloadError`, and `data-skin="studio"`).

## Rebasing on a Newer OpenCode Release

1. Update `UPSTREAM_TAG`, `UPSTREAM_COMMIT`, and (if changed) `BUN_VERSION` in `opencode-embed/VERSION`.
2. Clone the new tag into `opencode-embed/work/` and run `git apply --3way ../patches/0001-embed-yj-studio-skin.patch`.
3. Resolve any conflicts in `packages/app/src/shell/shell.tsx`, `packages/app/src/session/screen.tsx`, `packages/app/src/app.tsx`, `packages/app/src/entry.tsx`, or `packages/app/public/oc-theme-preload.js`.
4. Re-export the patch:
   ```bash
   git add -N packages/app/src/runtime/embed.ts packages/app/src/studio-skin.css
   git diff HEAD > ../patches/0001-embed-yj-studio-skin.patch
   ```
5. Run `./opencode-embed/build.sh` and confirm all portal rewrite compatibility checks pass.

## Portal Deployment (Owner-Only)

No changes to the portal reverse-proxy rewrite logic are required because the build preserves upstream's standard `/_assets/` layout, DOMPurify `beforeSanitizeAttributes` hook, and base-path helper. Note that Vite inlines `oc-theme-preload.js` into `<script id="oc-theme-preload-script">` inside `dist/index.html`, which changes that inline script's SHA-256 CSP hash—ensure the static OpenCode web server (`ocweb`) / portal computes or updates the `script-src` SHA-256 hash from the built `index.html`:

1. Run `./opencode-embed/build.sh` to produce `opencode-embed/dist/`.
2. Install `opencode-embed/dist/` as a root-owned, read-only directory (`root:root`, dirs `0755`, files `0644`) and point the static OpenCode web service (`ocweb`) at it (updating/computing the `script-src` SHA-256 CSP hash from `dist/index.html` if pinned).
3. Restart the static OpenCode web service and portal cache if applicable. If `ocweb` is still serving stock OpenCode, VisuHive-Studio's bridge automatically falls back to its built-in CSS + hotkey blocker.
