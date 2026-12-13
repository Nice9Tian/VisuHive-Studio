// VisuHive-Studio MCP tool definitions built on the visuhive-mcp SDK.

import { defineTool, ToolError } from 'visuhive-mcp'

const DEFAULT_SNAPSHOT_LIMIT = 30
const DEFAULT_POST_SENDER = 'MCP Assistant'

function formatLocation(loc) {
  if (!loc || typeof loc !== 'object') return '位置未知'
  if (loc.kind === 'session' && loc.sessionId) {
    return `会话 \`${loc.sessionId}\``
  }
  if (loc.kind === 'files' && loc.path) {
    return `文件 \`${loc.path}\``
  }
  return '位置未知'
}

function formatTimestamp(ts) {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return 'unknown'
  const ms = ts < 1e12 ? ts * 1000 : ts
  try {
    return new Date(ms).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, 'Z')
  } catch {
    return String(ts)
  }
}

function formatMtime(mtime) {
  if (mtime === null || mtime === undefined || mtime === '') return '—'
  if (typeof mtime === 'number' && Number.isFinite(mtime)) {
    return formatTimestamp(mtime)
  }
  return String(mtime)
}

export function toStudioToolError(err, actionLabel = 'Studio 工具执行') {
  if (err instanceof ToolError || err?.isToolError === true) {
    return err
  }

  const message = err?.message ? String(err.message) : `${actionLabel}失败。`
  const code = typeof err?.code === 'string' ? err.code : ''
  const status = typeof err?.status === 'number' ? err.status : null

  if (code === 'BINARY_FILE') {
    return new ToolError(`无法读取二进制文件：${message}`, { code: 'BINARY_FILE' })
  }
  if (status === 404) {
    return new ToolError(`目标不存在 (404)：${message}`, { code: 'NOT_FOUND' })
  }
  if (status === 403) {
    return new ToolError(`上游拒绝访问 (403)：${message}`, { code: 'FORBIDDEN' })
  }
  if (code === 'ETIMEDOUT') {
    return new ToolError(`${actionLabel}超时：${message}`, { code: 'TIMEOUT' })
  }
  if (
    code === 'ECONNREFUSED' ||
    code === 'ECONNRESET' ||
    code === 'ENOTFOUND' ||
    code === 'EHOSTUNREACH' ||
    code.startsWith('ERR_TLS_') ||
    code.includes('CERT')
  ) {
    return new ToolError(`VisuHive-Studio 上游不可达或连接失败：${message}`, {
      code: 'UPSTREAM_UNAVAILABLE',
    })
  }

  return new ToolError(`${actionLabel}失败：${message}`, {
    code: code || 'STUDIO_TOOL_ERROR',
  })
}

function hasCollabEndpoint(client) {
  if (!client || typeof client.collabSnapshot !== 'function' || typeof client.collabPost !== 'function') {
    return false
  }
  if ('collabBaseUrl' in client) {
    return Boolean(client.collabBaseUrl)
  }
  return true
}

function hasFilesEndpoint(client) {
  if (!client || typeof client.filesList !== 'function' || typeof client.filesRead !== 'function') {
    return false
  }
  if ('filesBaseUrl' in client) {
    return Boolean(client.filesBaseUrl)
  }
  return true
}

function formatCollabSnapshot(snapshot, limit) {
  const lines = []
  const scopeLabel = snapshot.channel ? `（频道：\`${snapshot.channel}\`）` : '（全部频道）'
  lines.push(`# VisuHive-Studio 协作空间快照${scopeLabel}`)
  lines.push('')

  const peers = Array.isArray(snapshot.peers) ? snapshot.peers : []
  lines.push(`## 在线成员 (${peers.length})`)
  if (peers.length === 0) {
    lines.push('- （当前无其他在线成员）')
  } else {
    for (const peer of peers) {
      lines.push(`- **${peer.name}** (\`${peer.id}\`) — ${formatLocation(peer.location)}`)
    }
  }
  lines.push('')

  const boards = Array.isArray(snapshot.boards) ? snapshot.boards : []
  lines.push('## 可用频道')
  let channelCount = 0
  for (const board of boards) {
    for (const ch of board.channels || []) {
      channelCount += 1
      const topic = ch.topic ? `：${ch.topic}` : ''
      lines.push(`- \`${board.id}/${ch.id}\`（${ch.name || ch.id}${topic}）`)
    }
  }
  if (channelCount === 0) {
    lines.push('- （无可用频道）')
  }
  lines.push('')

  const history = Array.isArray(snapshot.history) ? snapshot.history : []
  lines.push(`## 近期聊天记录（每频道最多 ${limit} 条）`)
  if (history.length === 0) {
    lines.push('- （暂无聊天记录）')
  } else {
    const grouped = new Map()
    for (const msg of history) {
      const key =
        msg?.to?.kind === 'channel'
          ? `${msg.to.board}/${msg.to.channel}`
          : snapshot.channel || 'public/lobby'
      let arr = grouped.get(key)
      if (!arr) {
        arr = []
        grouped.set(key, arr)
      }
      arr.push(msg)
    }

    for (const [channelKey, msgs] of grouped.entries()) {
      const total = msgs.length
      const recent = total > limit ? msgs.slice(total - limit) : msgs
      const omitted = total - recent.length
      const extra = omitted > 0 ? `，已省略更早 ${omitted} 条` : ''
      lines.push(`### #${channelKey}（返回 ${recent.length} 条${extra}）`)
      for (const msg of recent) {
        lines.push(`- [${formatTimestamp(msg.ts)}] **${msg.name || msg.from || 'unknown'}**: ${msg.text ?? ''}`)
      }
    }
  }

  return lines.join('\n')
}

export function createStudioTools({ client = null, isAllowed = () => false } = {}) {
  const checkAllowed = typeof isAllowed === 'function' ? isAllowed : () => false
  const collabReady = hasCollabEndpoint(client)
  const filesReady = hasFilesEndpoint(client)

  const collabVisible = (ctx) => Boolean(collabReady && checkAllowed(ctx))
  const filesVisible = (ctx) => Boolean(filesReady && checkAllowed(ctx))

  const collabSnapshotTool = defineTool({
    name: 'studio_collab_snapshot',
    title: 'Studio Collab Snapshot',
    description:
      '获取 VisuHive-Studio 协作空间的实时快照，包括在线成员列表、各自当前查看的会话/文件路径、可用看板频道以及近期频道聊天记录。',
    mode: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        channel: {
          type: 'string',
          description:
            '可选：筛选特定频道，如 "public/lobby" 或 "lobby"；不填返回所有看板频道近期消息与在线成员快照',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          description: '可选：每个频道返回的最近消息条数上限（1..100，默认 30）',
        },
      },
      additionalProperties: false,
    },
    isVisible: collabVisible,
    async handler(args) {
      if (!collabReady) {
        throw new ToolError('VisuHive-Studio 协作上游未配置（缺少 STUDIO_PORTAL_URL 或 STUDIO_COLLAB_ORIGIN）。', {
          code: 'NOT_CONFIGURED',
        })
      }
      const limit = args.limit ?? DEFAULT_SNAPSHOT_LIMIT
      try {
        const snapshot = await client.collabSnapshot({ channel: args.channel })
        return formatCollabSnapshot(snapshot, limit)
      } catch (err) {
        throw toStudioToolError(err, '获取协作空间快照')
      }
    },
  })

  const collabPostTool = defineTool({
    name: 'studio_collab_post',
    title: 'Studio Collab Post',
    description:
      '向 VisuHive-Studio 协作空间的指定频道发送一条聊天消息，消息将写入频道历史并实时广播给所有在线协作者。',
    mode: 'write-additive',
    inputSchema: {
      type: 'object',
      properties: {
        channel: {
          type: 'string',
          description: '目标频道，如 "public/lobby"、"public/help"、"public/random"（缺省 "public/lobby"）',
        },
        text: {
          type: 'string',
          minLength: 1,
          maxLength: 2000,
          description: '要发送的消息正文（非空，最多 2000 字）',
        },
        sender_label: {
          type: 'string',
          minLength: 1,
          maxLength: 24,
          description: '可选：显示的发送者名称（最多 24 字，缺省 "MCP Assistant"）',
        },
      },
      required: ['text'],
      additionalProperties: false,
    },
    isVisible: collabVisible,
    async handler(args) {
      if (!collabReady) {
        throw new ToolError('VisuHive-Studio 协作上游未配置（缺少 STUDIO_PORTAL_URL 或 STUDIO_COLLAB_ORIGIN）。', {
          code: 'NOT_CONFIGURED',
        })
      }
      try {
        const result = await client.collabPost({
          channel: args.channel || 'public/lobby',
          text: args.text,
          senderLabel: args.sender_label || DEFAULT_POST_SENDER,
        })
        return `已发送消息至频道 \`${result.channel}\`（发送者：${result.sender}）：\n> ${result.text}`
      } catch (err) {
        throw toStudioToolError(err, '发送协作频道消息')
      }
    },
  })

  const filesListTool = defineTool({
    name: 'studio_files_list',
    title: 'Studio Files List',
    description:
      '列出 VisuHive-Studio 工作区指定目录下的文件和子目录（包含类型、字节大小、修改时间及符号链接标记）。',
    mode: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: '工作区相对目录路径，空字符串或 "." 表示根目录',
        },
        show_hidden: {
          type: 'boolean',
          description: '是否包含点号开头的隐藏文件/目录（默认 false）',
        },
      },
      additionalProperties: false,
    },
    isVisible: filesVisible,
    async handler(args) {
      if (!filesReady) {
        throw new ToolError('VisuHive-Studio 文件上游未配置（缺少 STUDIO_PORTAL_URL 或 STUDIO_FILES_ORIGIN）。', {
          code: 'NOT_CONFIGURED',
        })
      }
      try {
        const res = await client.filesList({
          path: args.path ?? '',
          showHidden: Boolean(args.show_hidden),
        })
        const headerExtra = res.skipped > 0 ? `，跳过 ${res.skipped} 项` : ''
        const lines = [`目录：${res.displayPath}（共 ${res.entries.length} 项${headerExtra}）`]
        if (res.entries.length === 0) {
          lines.push('（空目录）')
        } else {
          for (const entry of res.entries) {
            const tag = entry.type === 'dir' ? '[DIR]' : '[FILE]'
            const linkFlag = entry.link ? ' [SYMLINK]' : ''
            const brokenFlag = entry.broken ? ' [BROKEN]' : ''
            lines.push(
              `- ${tag} ${entry.name}${linkFlag}${brokenFlag} | size=${entry.size} B | mtime=${formatMtime(entry.mtime)}`,
            )
          }
        }
        return lines.join('\n')
      } catch (err) {
        throw toStudioToolError(err, '列出工作区目录')
      }
    },
  })

  const filesReadTool = defineTool({
    name: 'studio_files_read',
    title: 'Studio Files Read',
    description:
      '读取 VisuHive-Studio 工作区指定文本/源码文件内容，返回带 1-based 行号的分段内容（单次上限 64 KB；自动拒绝二进制文件）。',
    mode: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          minLength: 1,
          description: '要读取的工作区相对文件路径',
        },
        start_line: {
          type: 'integer',
          minimum: 1,
          description: '起始行号（从 1 开始，默认 1）',
        },
        end_line: {
          type: 'integer',
          minimum: 1,
          description: '结束行号（含，可选；单次输出上限 64 KB）',
        },
      },
      required: ['path'],
      additionalProperties: false,
    },
    isVisible: filesVisible,
    async handler(args) {
      if (!filesReady) {
        throw new ToolError('VisuHive-Studio 文件上游未配置（缺少 STUDIO_PORTAL_URL 或 STUDIO_FILES_ORIGIN）。', {
          code: 'NOT_CONFIGURED',
        })
      }
      const startLine = args.start_line ?? 1
      const endLine = args.end_line ?? null
      if (endLine !== null && endLine < startLine) {
        throw new ToolError(`参数 end_line (${endLine}) 不能小于 start_line (${startLine})。`, {
          code: 'INVALID_ARGS',
        })
      }
      try {
        const res = await client.filesRead({
          path: args.path,
          startLine,
          endLine,
        })
        const rangeLabel =
          res.endLine >= res.startLine && res.startLine > 0
            ? `${res.startLine}-${res.endLine}${res.totalLines !== null ? ` / ${res.totalLines}` : ''}`
            : '(empty)'
        const header = [
          `文件：~/${res.path}`,
          `行区间：${rangeLabel}`,
          `截断：${res.truncated ? '是' : '否'}`,
          `字节：${res.byteLength}`,
        ].join(' | ')

        if (res.totalLines === 0 && !res.content) {
          return `${header}\n\n（空文件）`
        }
        if (res.endLine === 0 && !res.content && res.totalLines !== null) {
          return `${header}\n\n（起始行 ${res.startLine} 超出文件总行数 ${res.totalLines}）`
        }
        return `${header}\n\n${res.content}`
      } catch (err) {
        throw toStudioToolError(err, '读取工作区文件')
      }
    },
  })

  return [collabSnapshotTool, collabPostTool, filesListTool, filesReadTool]
}
