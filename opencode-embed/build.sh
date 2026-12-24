#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=VERSION
source "${SCRIPT_DIR}/VERSION"

WORK_DIR="${OPENCODE_EMBED_WORK_DIR:-${SCRIPT_DIR}/work}"
OUT_DIR="${OPENCODE_EMBED_OUT_DIR:-${SCRIPT_DIR}/dist}"
PATCH_FILE="${SCRIPT_DIR}/patches/0001-embed-yj-studio-skin.patch"

BUN_BIN="${BUN_BIN:-$(command -v bun || true)}"
if [[ -z "${BUN_BIN}" && -x "${HOME}/.bun/bin/bun" ]]; then
  BUN_BIN="${HOME}/.bun/bin/bun"
fi
if [[ -z "${BUN_BIN}" ]]; then
  echo "error: bun (>= ${BUN_VERSION}) is required to build @opencode/app." >&2
  echo "Install locally with: curl -fsSL https://bun.sh/install | bash -s \"bun-v${BUN_VERSION}\"" >&2
  exit 1
fi

echo "[opencode-embed] Using bun: ${BUN_BIN} ($("${BUN_BIN}" --version))"
echo "[opencode-embed] Target upstream: ${UPSTREAM_REPO} @ ${UPSTREAM_TAG} (${UPSTREAM_COMMIT})"

if [[ -d "${WORK_DIR}/.git" ]]; then
  echo "[opencode-embed] Reusing existing worktree at ${WORK_DIR}"
  git -C "${WORK_DIR}" fetch --depth 1 origin "refs/tags/${UPSTREAM_TAG}:refs/tags/${UPSTREAM_TAG}"
  git -C "${WORK_DIR}" reset --hard "${UPSTREAM_COMMIT}"
  git -C "${WORK_DIR}" clean -fd
else
  rm -rf "${WORK_DIR}"
  git clone --depth 1 --branch "${UPSTREAM_TAG}" "${UPSTREAM_REPO}" "${WORK_DIR}"
fi

ACTUAL_COMMIT="$(git -C "${WORK_DIR}" rev-parse HEAD)"
if [[ "${ACTUAL_COMMIT}" != "${UPSTREAM_COMMIT}" ]]; then
  echo "error: expected commit ${UPSTREAM_COMMIT}, got ${ACTUAL_COMMIT}" >&2
  exit 1
fi

echo "[opencode-embed] Applying ${PATCH_FILE}"
git -C "${WORK_DIR}" apply --check "${PATCH_FILE}"
git -C "${WORK_DIR}" apply "${PATCH_FILE}"

echo "[opencode-embed] Installing workspace dependencies"
(cd "${WORK_DIR}" && "${BUN_BIN}" install --ignore-scripts)

echo "[opencode-embed] Running request-queue unit tests"
(cd "${WORK_DIR}/packages/app" && "${BUN_BIN}" test src/runtime/server/request-queue-machine.test.ts src/runtime/server/request-queue.test.ts)

echo "[opencode-embed] Building packages/app"
(cd "${WORK_DIR}/packages/app" && "${BUN_BIN}" run build)

rm -rf "${OUT_DIR}"
cp -a "${WORK_DIR}/packages/app/dist" "${OUT_DIR}"

echo "[opencode-embed] Verifying portal proxy rewrite compatibility"
python3 - "${OUT_DIR}" <<'PY'
import glob, os, re, sys

dist = sys.argv[1]
html_path = os.path.join(dist, "index.html")
preload_path = os.path.join(dist, "oc-theme-preload.js")

with open(html_path, "r", encoding="utf-8") as f:
    html = f.read()
with open(preload_path, "r", encoding="utf-8") as f:
    preload = f.read()

HOOK_RE = re.compile(r"([A-Za-z_$][\w$]*)\.addHook\(`beforeSanitizeAttributes`,")
BASE_RE = re.compile(r"([A-Za-z_$][\w$]*)\(`/`\)(;function \1\(e\)\{let t=\(e\?\?``\)\.replace)")
PRELOAD_OLD = "var e=function(e){return`/`+e}"
SW_RE = re.compile(r"navigator\.serviceWorker\.register\(`/sw\.js`\)")
STALL_8S_RE = re.compile(r"stallMs\s*[:=]\s*(?:[A-Za-z_$][\w$]*\.stallMs\?\?)?(?:8e3|8000)\b")
STALL_2S_RE = re.compile(r"stallMs\s*[:=]\s*(?:[A-Za-z_$][\w$]*\.stallMs\?\?)?(?:2e3|2000)\b")

base_hits, preload_hits, hook_hits, sw_hits, theme_hits, session_event_hits, nav_hits, preload_err_hits, queue_stall_hits, skin_hits = [], [], [], [], [], [], [], [], [], []
for p in glob.glob(os.path.join(dist, "_assets", "*.js")):
    with open(p, "r", encoding="utf-8", errors="ignore") as f:
        t = f.read()
    name = os.path.basename(p)
    if "(`/`)" in t and BASE_RE.search(t):
        base_hits.append(name)
    if PRELOAD_OLD in t:
        preload_hits.append(name)
    if "beforeSanitizeAttributes" in t and HOOK_RE.search(t):
        hook_hits.append(name)
    if "serviceWorker.register" in t and SW_RE.search(t):
        sw_hits.append(name)
    if "yj-studio:theme" in t:
        theme_hits.append(name)
    if "yj-studio:session-event" in t:
        session_event_hits.append(name)
    if "yj-studio:navigate" in t and "yj-studio:ready" in t and "yj-studio:navigated" in t:
        nav_hits.append(name)
    if "vite:preloadError" in t:
        preload_err_hits.append(name)
    if "server thrashing detected" in t:
        assert not STALL_2S_RE.search(t), f"{name} still uses legacy 2000ms request-queue stallMs threshold"
        if STALL_8S_RE.search(t):
            queue_stall_hits.append(name)

for p in glob.glob(os.path.join(dist, "_assets", "*.css")):
    with open(p, "r", encoding="utf-8", errors="ignore") as f:
        t = f.read()
    if 'data-skin="studio"' in t or "data-skin=studio" in t:
        skin_hits.append(os.path.basename(p))

html_refs = re.findall(r'/_assets/[^"\'\s>]+', html)
assert '"/_assets/' in html, "index.html missing /_assets/ references"
assert "yj-studio" in preload and "studio" in preload, "oc-theme-preload.js missing embed/skin hooks"
assert base_hits, "BASE_RE did not match any built JS chunk"
assert preload_hits, "PRELOAD_OLD (yj-portal preload-helper rewrite) did not match any built JS chunk"
assert any(n.startswith("preload-helper-") for n in preload_hits), (
    f"PRELOAD_OLD must stay isolated in a preload-helper-* chunk, got: {preload_hits}"
)
assert hook_hits, "HOOK_RE (beforeSanitizeAttributes) did not match any built JS chunk"
assert theme_hits, "yj-studio:theme postMessage handler not found in built JS"
assert session_event_hits, "yj-studio:session-event postMessage bridge not found in built JS"
assert nav_hits, "yj-studio:navigate / ready / navigated SPA bridge not found in built JS"
assert preload_err_hits, "vite:preloadError recovery handler not found in built JS"
assert queue_stall_hits, "server-request-queue with 8000ms stallMs threshold not found in built JS"
assert skin_hits, "studio skin CSS not found in built CSS"

print(f"  /_assets/ in index.html : OK ({len(html_refs)} asset refs)")
print(f"  BASE_RE                 : OK ({', '.join(base_hits)})")
print(f"  PRELOAD_OLD             : OK ({', '.join(preload_hits)})")
print(f"  HOOK_RE                 : OK ({', '.join(hook_hits)})")
print(f"  SW_RE                   : OK ({', '.join(sw_hits) if sw_hits else 'not present'})")
print(f"  yj-studio:theme handler : OK ({', '.join(theme_hits)})")
print(f"  yj-studio:session-event : OK ({', '.join(session_event_hits)})")
print(f"  yj-studio:navigate SPA  : OK ({', '.join(nav_hits)})")
print(f"  vite:preloadError guard : OK ({', '.join(preload_err_hits)})")
print(f"  request-queue stallMs   : OK ({', '.join(queue_stall_hits)})")
print(f"  studio skin CSS         : OK ({', '.join(skin_hits)})")
PY

echo "[opencode-embed] Build complete: ${OUT_DIR}"
