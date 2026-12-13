// Entry point for @visuhive/studio-mcp plugin and client exports.

import {
  createStudioClient,
  loadStudioClientConfig,
  normalizeRelPath,
  parseChannel,
  DEFAULT_MAX_READ_BYTES,
  DEFAULT_MAX_DOWNLOAD_BYTES,
  DEFAULT_TIMEOUT_MS,
} from './studio-client.mjs'
import { createStudioTools, toStudioToolError } from './studio-tools.mjs'

const STUDIO_INSTRUCTIONS =
  'VisuHive-Studio 团队协作空间工具：可查看团队在线成员与频道聊天快照（studio_collab_snapshot）、向协作频道发言（studio_collab_post），以及浏览和带行号分段读取工作区文件（studio_files_list、studio_files_read）。'

function isEnvLikeObject(obj) {
  if (!obj || typeof obj !== 'object') return false
  return Object.keys(obj).some((key) => key.startsWith('STUDIO_'))
}

function parseAllowedAccounts(raw) {
  const set = new Set()
  if (!raw) return set
  const items =
    raw instanceof Set
      ? [...raw]
      : Array.isArray(raw)
        ? raw
        : typeof raw === 'string'
          ? raw.split(',')
          : []
  for (const item of items) {
    const id = String(item ?? '').trim()
    if (id) set.add(id)
  }
  return set
}

/**
 * Creates a visuhive-mcp PluginDescriptor for the `studio` namespace.
 *
 * Security model (fail-closed):
 * - If `allowedAccounts` (via options or `STUDIO_ALLOWED_ACCOUNTS`) is empty, or
 *   `ctx.auth?.account?.id` is not in the allowlist, all Studio tools return
 *   `isVisible(ctx) === false` (hidden from `tools/list`, rejected on `tools/call`).
 * - If no upstream endpoints are configured and no `client` is injected, the plugin
 *   initializes gracefully without crashing the host gateway and hides unconfigured tools.
 */
export function createStudioPlugin(options = {}) {
  const opts = options && typeof options === 'object' ? options : {}
  const envLike = isEnvLikeObject(opts)

  const envSource = envLike
    ? opts
    : opts.env !== undefined
      ? opts.env
      : opts.client || opts.portalUrl || opts.collabOrigin || opts.filesOrigin || opts.allowedAccounts !== undefined
        ? {}
        : process.env

  const envConfig = loadStudioClientConfig(envSource)

  const allowedAccountsSource =
    !envLike && opts.allowedAccounts !== undefined ? opts.allowedAccounts : envConfig.allowedAccounts
  const allowedAccounts = parseAllowedAccounts(allowedAccountsSource)

  const requiredGroupRaw =
    !envLike && opts.requiredGroup !== undefined
      ? opts.requiredGroup
      : envSource?.STUDIO_REQUIRED_GROUP !== undefined
        ? envSource.STUDIO_REQUIRED_GROUP
        : 'yj_studio'
  const requiredGroup = typeof requiredGroupRaw === 'string' ? requiredGroupRaw.trim() : ''

  const isAllowed = (ctx) => {
    if (requiredGroup) {
      const groups = Array.isArray(ctx?.auth?.account?.groups)
        ? ctx.auth.account.groups
        : Array.isArray(ctx?.auth?.groups)
          ? ctx.auth.groups
          : []
      if (groups.includes(requiredGroup)) return true
    }
    if (allowedAccounts.size === 0) return false
    const accountId = ctx?.auth?.account?.id
    return typeof accountId === 'string' && accountId.length > 0 && allowedAccounts.has(accountId)
  }

  let client = !envLike && opts.client ? opts.client : null
  if (!client) {
    const clientConfig = envLike
      ? envConfig
      : {
          portalUrl: opts.portalUrl ?? envConfig.portalUrl,
          portalPrefix: opts.portalPrefix ?? envConfig.portalPrefix,
          caFile: opts.caFile ?? envConfig.caFile,
          caCert: opts.caCert,
          portalServername: opts.portalServername ?? envConfig.portalServername,
          portalOrigin: opts.portalOrigin ?? envConfig.portalOrigin,
          bridgeHeader: opts.bridgeHeader ?? envConfig.bridgeHeader,
          bridgeSecretFile: opts.bridgeSecretFile ?? envConfig.bridgeSecretFile,
          bridgeSecret: opts.bridgeSecret ?? envConfig.bridgeSecret,
          allowedAccounts: [...allowedAccounts],
          collabOrigin: opts.collabOrigin ?? envConfig.collabOrigin,
          filesOrigin: opts.filesOrigin ?? envConfig.filesOrigin,
          timeoutMs: opts.timeoutMs ?? envConfig.timeoutMs,
          senderLabel: opts.senderLabel ?? envConfig.senderLabel,
        }

    const hasAnyEndpoint = Boolean(
      clientConfig.portalUrl || clientConfig.collabOrigin || clientConfig.filesOrigin,
    )
    if (hasAnyEndpoint) {
      client = createStudioClient(clientConfig)
    }
  }

  return {
    namespace: 'studio',
    instructions: STUDIO_INSTRUCTIONS,
    tools: createStudioTools({ client, isAllowed }),
  }
}

export {
  createStudioClient,
  loadStudioClientConfig,
  createStudioTools,
  toStudioToolError,
  normalizeRelPath,
  parseChannel,
  DEFAULT_MAX_READ_BYTES,
  DEFAULT_MAX_DOWNLOAD_BYTES,
  DEFAULT_TIMEOUT_MS,
}
