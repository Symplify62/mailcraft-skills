#!/usr/bin/env node
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { mailcraftFetch } from './lib/auth.mjs'
import { readCredentials, readManifest } from './lib/config.mjs'

const BOOL_FLAGS = new Set(['unread', 'remote', 'help', 'raw', 'all-day', 'no-all-day'])
const VALUE_FLAGS = new Set([
  'view',
  'account',
  'folder',
  'limit',
  'offset',
  'max-chars',
  'out',
  'to',
  'cc',
  'bcc',
  'subject',
  'body',
  'html',
  'thread',
  'reply-to',
  'signature',
  'attach',
  'source-attach',
  'draft-key',
  'status',
  'proposals',
  'runs',
  'kind',
  'from',
  'title',
  'description',
  'location',
  'start',
  'end',
  'due',
  'priority',
  'remind'
])
const KNOWN_FLAGS = new Set([...BOOL_FLAGS, ...VALUE_FLAGS])

function isKnownFlagToken(tok) {
  if (!tok.startsWith('--') || tok.length <= 2) return false
  const eq = tok.indexOf('=')
  const name = eq > 2 ? tok.slice(2, eq) : tok.slice(2)
  return KNOWN_FLAGS.has(name)
}

export function parseOptionalBoolFlag(val) {
  if (val === undefined) return undefined
  if (typeof val === 'boolean') return val
  const norm = String(val).trim().toLowerCase()
  if (norm === 'true' || norm === '1' || norm === 'yes') return true
  if (norm === 'false' || norm === '0' || norm === 'no') return false
  throw new Error(`无效的布尔参数值: ${val}（请使用 true/false）`)
}

export function sanitizeAttachmentFilename(rawName, attachmentId) {
  const leaf = String(rawName || '')
    .split(/[/\\]/)
    .pop() || ''
  const cleaned = leaf
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[:*?"<>|]/g, '_')
    .replace(/^\.+/, '')
    .trim()
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return `attachment-${attachmentId}.bin`
  }
  return cleaned
}

export function parseCli(argv) {
  const positional = []
  const flags = {}
  const multiFlags = new Set(['attach', 'source-attach'])
  const pushFlag = (key, val) => {
    if (multiFlags.has(key)) {
      if (!Array.isArray(flags[key])) flags[key] = []
      flags[key].push(val)
    } else {
      flags[key] = val
    }
  }
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i]
    if (!tok.startsWith('--')) {
      positional.push(tok)
      continue
    }
    const eq = tok.indexOf('=')
    if (eq > 2) {
      pushFlag(tok.slice(2, eq), tok.slice(eq + 1))
      continue
    }
    const key = tok.slice(2)
    if (key === 'no-all-day') {
      flags['all-day'] = false
    } else if (BOOL_FLAGS.has(key)) {
      flags[key] = true
    } else if (i + 1 < argv.length && !isKnownFlagToken(argv[i + 1])) {
      pushFlag(key, argv[i + 1])
      i += 1
    } else {
      throw new Error(`参数 --${key} 缺少值`)
    }
  }
  return { positional, flags }
}

function splitList(raw) {
  if (!raw) return undefined
  const items = String(raw)
    .split(/[,;，；\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  return items.length > 0 ? items : undefined
}

function guessMimeType(filename) {
  const ext = extname(filename).toLowerCase()
  const map = {
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.txt': 'text/plain; charset=utf-8',
    '.csv': 'text/csv; charset=utf-8',
    '.md': 'text/markdown; charset=utf-8',
    '.json': 'application/json',
    '.html': 'text/html; charset=utf-8',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.ppt': 'application/vnd.ms-powerpoint',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.zip': 'application/zip'
  }
  return map[ext] || 'application/octet-stream'
}

async function uploadLocalAttachment(filePath) {
  const fullPath = resolve(filePath)
  const buf = readFileSync(fullPath)
  const name = basename(fullPath)
  const contentType = guessMimeType(name)
  const form = new FormData()
  form.append('file', new Blob([buf], { type: contentType }), name)
  const { response } = await mailcraftFetch('/api/v1/attachments', {
    method: 'POST',
    body: form
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok || !payload?.attachment?.blobSha256) {
    throw new Error(payload?.error || `上传附件失败 (HTTP ${response.status})`)
  }
  return payload.attachment
}

function parseSourceAttachList(items) {
  if (!Array.isArray(items) || items.length === 0) return undefined
  return items.map((entry) => {
    const [mRaw, aRaw] = String(entry).split(':')
    const messageId = Number(mRaw)
    const attachmentId = Number(aRaw)
    if (!Number.isInteger(messageId) || messageId <= 0 || !Number.isInteger(attachmentId) || attachmentId <= 0) {
      throw new Error(`--source-attach 格式应为 <messageId>:<attachmentId>，收到: ${entry}`)
    }
    return { messageId, attachmentId }
  })
}

async function callMcpTool(name, args = {}) {
  const { response } = await mailcraftFetch('/api/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'MCP-Protocol-Version': '2025-06-18'
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args }
    })
  })

  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(payload?.error?.message || payload?.error || `HTTP ${response.status}`)
  }
  if (payload?.error) {
    throw new Error(payload.error.message || JSON.stringify(payload.error))
  }
  const result = payload?.result
  const data = result?.structuredContent ?? result?.content?.[0]?.text ?? result
  if (result?.isError) {
    const errText = typeof data === 'object' && data?.error ? data.error : JSON.stringify(data)
    throw new Error(String(errText))
  }
  return data
}

function printHelp() {
  const manifest = readManifest()
  console.log(`MailCraft CLI (Skill v${manifest.version})

命令:
  accounts
  sync <accountId>
  search [query] [--view inbox|unread|starred|sent|archive|spam|trash|all] [--account ID] [--folder ID] [--unread] [--remote] [--limit 20]
  read <threadId> [--max-chars 6000]
  fetch-body <messageId>
  attachment-text <messageId> <attachmentId>
  attachment-download <messageId> <attachmentId> [--out ./filename]
  upload-attachment <filePath>
  drafts [--account ID] [--limit 30]
  draft --to "a@b.com" --subject "..." --body "..." [--account ID] [--cc "..."] [--bcc "..."] [--thread ID] [--reply-to ID] [--signature default|none|ID] [--attach ./file.pdf] [--source-attach msgId:attId]
  draft-delete <draftKey>
  send  --to "a@b.com" --subject "..." --body "..." [--account ID] [--cc "..."] [--bcc "..."] [--thread ID] [--reply-to ID] [--signature default|none|ID] [--attach ./file.pdf] [--source-attach msgId:attId]
  outbox [--status all|scheduled|pending_approval|sent|failed] [--account ID] [--limit 30]
  outbox-cancel <outboxJobId>
  organize <threadId> <action> [--folder ID]
  organize-bulk <action> <id1,id2,...> [--folder ID]
  sql "<SELECT ...>"
  spam-audit [--limit 30]
  contacts [query] [--limit 20]
  folders
  signatures [--account ID]
  memories [query] [--proposals pending|approved|dismissed|all]
  automations [--runs active|unread|archived] [--limit 20]
  calendar list [--kind all|event|todo] [--status pending|completed|cancelled|all] [--from ISO] [--to ISO] [--thread ID] [--limit 50]
  calendar create --title "..." [--kind event|todo] [--start ISO] [--end ISO] [--due ISO] [--all-day|--no-all-day] [--priority low|normal|high|urgent] [--location "..."] [--description "..."] [--thread ID] [--remind MINUTES|none]
  calendar update <id> [--kind event|todo] [--title "..."] [--status pending|completed|cancelled] [--start ISO|none] [--end ISO|none] [--due ISO|none] [--all-day|--no-all-day] [--priority ...] [--location "..."] [--description "..."] [--thread ID|none] [--remind MINUTES|none]
  calendar delete <id>
  whoami
  call <toolName> '<jsonArgs>'
`)
}

async function main() {
  const { positional, flags } = parseCli(process.argv.slice(2))
  const cmd = positional[0]
  if (!cmd || flags.help || cmd === 'help') {
    printHelp()
    return
  }

  let output
  switch (cmd) {
    case 'whoami': {
      const creds = readCredentials()
      if (!creds) throw new Error('尚未登录，请先运行 setup.mjs login')
      const accounts = await callMcpTool('mail_list_accounts', {})
      output = {
        url: creds.url,
        authType: creds.authType,
        expiresAt: creds.expiresAt || null,
        accounts
      }
      break
    }

    case 'accounts':
      output = await callMcpTool('mail_list_accounts', {})
      break

    case 'sync': {
      const accountId = Number(positional[1])
      if (!Number.isInteger(accountId) || accountId <= 0) throw new Error('用法: sync <accountId>')
      output = await callMcpTool('mail_account_sync', { accountId })
      break
    }

    case 'search': {
      const q = positional.slice(1).join(' ').trim()
      if (flags.remote) {
        if (!q) throw new Error('远程穿透搜索需要提供关键词，例如: search "invoice" --remote')
        output = await callMcpTool('mail_search_remote', {
          q,
          ...(flags.account ? { accountId: Number(flags.account) } : {}),
          ...(flags.limit ? { limit: Number(flags.limit) } : {})
        })
      } else {
        output = await callMcpTool('mail_search', {
          ...(q ? { q } : {}),
          ...(flags.view ? { view: String(flags.view) } : {}),
          ...(flags.account ? { accountId: Number(flags.account) } : {}),
          ...(flags.folder ? { virtualFolderId: Number(flags.folder) } : {}),
          ...(flags.unread ? { unreadOnly: true } : {}),
          ...(flags.limit ? { limit: Number(flags.limit) } : {}),
          ...(flags.offset ? { offset: Number(flags.offset) } : {})
        })
      }
      break
    }

    case 'read': {
      const threadId = Number(positional[1])
      if (!Number.isInteger(threadId) || threadId <= 0) throw new Error('请提供有效的 threadId')
      output = await callMcpTool('mail_read_thread', {
        threadId,
        ...(flags['max-chars'] ? { maxBodyCharsPerMessage: Number(flags['max-chars']) } : {})
      })
      break
    }

    case 'fetch-body': {
      const messageId = Number(positional[1])
      if (!Number.isInteger(messageId) || messageId <= 0) throw new Error('请提供有效的 messageId')
      output = await callMcpTool('mail_fetch_remote_body', { messageId })
      break
    }

    case 'attachment-text': {
      const messageId = Number(positional[1])
      const attachmentId = Number(positional[2])
      if (!messageId || !attachmentId) throw new Error('用法: attachment-text <messageId> <attachmentId>')
      output = await callMcpTool('mail_read_attachment', { messageId, attachmentId })
      break
    }

    case 'attachment-download': {
      const messageId = Number(positional[1])
      const attachmentId = Number(positional[2])
      if (!messageId || !attachmentId) throw new Error('用法: attachment-download <messageId> <attachmentId> [--out path]')
      const signed = await callMcpTool('mail_get_attachment_download_url', { messageId, attachmentId })
      const downloadUrl = signed?.downloadUrl
      if (!downloadUrl) throw new Error('服务端未返回有效下载链接')
      const dlRes = await fetch(downloadUrl)
      if (!dlRes.ok) throw new Error(`下载附件失败 (HTTP ${dlRes.status})`)
      const buf = Buffer.from(await dlRes.arrayBuffer())
      const safeName = sanitizeAttachmentFilename(signed.filename, attachmentId)
      const outPath = resolve(String(flags.out || safeName))
      mkdirSync(dirname(outPath), { recursive: true })
      writeFileSync(outPath, buf)
      output = {
        ok: true,
        savedPath: outPath,
        filename: signed.filename,
        byteSize: buf.byteLength,
        contentType: signed.contentType || null
      }
      break
    }

    case 'upload-attachment': {
      const filePath = positional[1]
      if (!filePath) throw new Error('用法: upload-attachment <filePath>')
      const attachment = await uploadLocalAttachment(filePath)
      output = { ok: true, attachment }
      break
    }

    case 'drafts':
      output = await callMcpTool('mail_drafts_list', {
        ...(flags.account ? { accountId: Number(flags.account) } : {}),
        ...(flags.limit ? { limit: Number(flags.limit) } : {})
      })
      break

    case 'draft-delete': {
      const draftKey = positional[1]
      if (!draftKey) throw new Error('用法: draft-delete <draftKey>')
      output = await callMcpTool('mail_draft_delete', { draftKey })
      break
    }

    case 'draft':
    case 'send': {
      const to = splitList(flags.to)
      const subject = String(flags.subject ?? '')
      const bodyText = String(flags.body ?? '')
      if (!to || !subject || !bodyText) {
        throw new Error(`用法: ${cmd} --to "a@b.com" --subject "主题" --body "正文" [--account ID] [--thread ID] [--attach ./file.pdf]`)
      }
      const uploadedAttachments = []
      if (Array.isArray(flags.attach)) {
        for (const pathItem of flags.attach) {
          const uploaded = await uploadLocalAttachment(pathItem)
          uploadedAttachments.push({
            blobSha256: uploaded.blobSha256,
            name: uploaded.name,
            contentType: uploaded.contentType
          })
        }
      }
      const sourceAttachments = parseSourceAttachList(flags['source-attach'])
      let signatureId
      if (flags.signature !== undefined) {
        const rawSig = String(flags.signature).trim()
        signatureId = rawSig === 'default' || rawSig === 'none' ? rawSig : Number(rawSig)
      }
      const toolName = cmd === 'draft' ? 'mail_draft_upsert' : 'mail_send'
      output = await callMcpTool(toolName, {
        ...(flags.account ? { accountId: Number(flags.account) } : {}),
        ...(flags.thread ? { threadId: Number(flags.thread) } : {}),
        ...(flags['reply-to'] ? { replyToMessageId: Number(flags['reply-to']) } : {}),
        to,
        ...(splitList(flags.cc) ? { cc: splitList(flags.cc) } : {}),
        ...(splitList(flags.bcc) ? { bcc: splitList(flags.bcc) } : {}),
        subject,
        bodyText,
        ...(flags.html ? { bodyHtml: String(flags.html) } : {}),
        ...(signatureId !== undefined ? { signatureId } : {}),
        ...(uploadedAttachments.length > 0 ? { attachments: uploadedAttachments } : {}),
        ...(sourceAttachments ? { sourceAttachments } : {}),
        ...(cmd === 'draft' && flags['draft-key'] ? { draftKey: String(flags['draft-key']) } : {})
      })
      break
    }

    case 'outbox':
      output = await callMcpTool('mail_outbox_list', {
        ...(flags.status ? { status: String(flags.status) } : {}),
        ...(flags.account ? { accountId: Number(flags.account) } : {}),
        ...(flags.limit ? { limit: Number(flags.limit) } : {})
      })
      break

    case 'outbox-cancel': {
      const outboxJobId = Number(positional[1])
      if (!Number.isInteger(outboxJobId) || outboxJobId <= 0) throw new Error('用法: outbox-cancel <outboxJobId>')
      output = await callMcpTool('mail_outbox_cancel', { outboxJobId })
      break
    }

    case 'organize': {
      const threadId = Number(positional[1])
      const action = String(positional[2] || '')
      if (!threadId || !action) throw new Error('用法: organize <threadId> <action> [--folder ID]')
      output = await callMcpTool('mail_organize', {
        threadId,
        action,
        ...(flags.folder ? { virtualFolderId: Number(flags.folder) } : {})
      })
      break
    }

    case 'organize-bulk': {
      const action = String(positional[1] || '')
      const rawIds = splitList(positional[2])
      const threadIds = (rawIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0)
      if (!action || threadIds.length === 0) {
        throw new Error('用法: organize-bulk <action> <id1,id2,...> [--folder ID]')
      }
      output = await callMcpTool('mail_organize_bulk', {
        threadIds,
        action,
        ...(flags.folder ? { virtualFolderId: Number(flags.folder) } : {})
      })
      break
    }

    case 'sql': {
      const sql = positional.slice(1).join(' ').trim()
      if (!sql) throw new Error('请提供只读 SQL 查询语句')
      output = await callMcpTool('mail_sql_query', { sql })
      break
    }

    case 'spam-audit':
      output = await callMcpTool('mail_spam_audit', flags.limit ? { limit: Number(flags.limit) } : {})
      break

    case 'contacts': {
      const q = positional.slice(1).join(' ').trim()
      output = await callMcpTool('mail_contacts_search', {
        ...(q ? { q } : {}),
        ...(flags.limit ? { limit: Number(flags.limit) } : {})
      })
      break
    }

    case 'folders':
      output = await callMcpTool('mail_folders_list', {})
      break

    case 'signatures':
      output = await callMcpTool('mail_signatures_list', {
        ...(flags.account ? { accountId: Number(flags.account) } : {})
      })
      break

    case 'memories': {
      const q = positional.slice(1).join(' ').trim()
      output = await callMcpTool('mail_memories_list', {
        ...(q ? { q } : {}),
        ...(flags.proposals ? { proposalStatus: String(flags.proposals) } : {})
      })
      break
    }

    case 'automations':
      output = await callMcpTool('mail_automations_list', {
        ...(flags.runs ? { runsFilter: String(flags.runs) } : {}),
        ...(flags.limit ? { runsLimit: Number(flags.limit) } : {})
      })
      break

    case 'calendar': {
      const sub = positional[1] || 'list'
      const parseNullableIso = (raw) => {
        if (raw === undefined) return undefined
        const s = String(raw).trim()
        return s === '' || s.toLowerCase() === 'none' || s.toLowerCase() === 'null' ? null : s
      }
      const parseNullableRemind = (raw) => {
        if (raw === undefined) return undefined
        const s = String(raw).trim().toLowerCase()
        if (s === '' || s === 'none' || s === 'null') return null
        const n = Number(s)
        if (!Number.isFinite(n) || n < 0) throw new Error(`无效的 --remind 分钟数: ${raw}`)
        return Math.round(n)
      }
      if (sub === 'list') {
        output = await callMcpTool('calendar_list', {
          ...(flags.kind ? { kind: String(flags.kind) } : {}),
          ...(flags.status ? { status: String(flags.status) } : {}),
          ...(flags.from ? { from: String(flags.from) } : {}),
          ...(flags.to ? { to: String(flags.to) } : {}),
          ...(flags.thread ? { threadId: Number(flags.thread) } : {}),
          ...(flags.limit ? { limit: Number(flags.limit) } : {})
        })
      } else if (sub === 'create') {
        const title = String(flags.title ?? '').trim()
        if (!title) throw new Error('用法: calendar create --title "标题" [--kind event|todo] [--start ISO] [--due ISO] [--remind 15]')
        const remind = parseNullableRemind(flags.remind)
        const allDay = parseOptionalBoolFlag(flags['all-day'])
        output = await callMcpTool('calendar_manage', {
          operation: 'create',
          title,
          ...(flags.kind ? { kind: String(flags.kind) } : {}),
          ...(flags.description !== undefined ? { description: String(flags.description) } : {}),
          ...(flags.location !== undefined ? { location: String(flags.location) } : {}),
          ...(flags.start !== undefined ? { startAt: parseNullableIso(flags.start) } : {}),
          ...(flags.end !== undefined ? { endAt: parseNullableIso(flags.end) } : {}),
          ...(flags.due !== undefined ? { dueAt: parseNullableIso(flags.due) } : {}),
          ...(allDay !== undefined ? { allDay } : {}),
          ...(flags.status ? { status: String(flags.status) } : {}),
          ...(flags.priority ? { priority: String(flags.priority) } : {}),
          ...(flags.thread ? { threadId: Number(flags.thread) } : {}),
          ...(remind !== undefined ? { remindBeforeMinutes: remind } : {})
        })
      } else if (sub === 'update') {
        const id = Number(positional[2])
        if (!Number.isInteger(id) || id <= 0) throw new Error('用法: calendar update <id> [--title "..."] [--status completed] ...')
        const remind = parseNullableRemind(flags.remind)
        const allDay = parseOptionalBoolFlag(flags['all-day'])
        let threadPatch = {}
        if (flags.thread !== undefined) {
          const tStr = String(flags.thread).trim().toLowerCase()
          threadPatch = { threadId: tStr === '' || tStr === 'none' || tStr === 'null' ? null : Number(tStr) }
        }
        output = await callMcpTool('calendar_manage', {
          operation: 'update',
          id,
          ...(flags.kind ? { kind: String(flags.kind) } : {}),
          ...(flags.title !== undefined ? { title: String(flags.title) } : {}),
          ...(flags.description !== undefined ? { description: String(flags.description) } : {}),
          ...(flags.location !== undefined ? { location: String(flags.location) } : {}),
          ...(flags.start !== undefined ? { startAt: parseNullableIso(flags.start) } : {}),
          ...(flags.end !== undefined ? { endAt: parseNullableIso(flags.end) } : {}),
          ...(flags.due !== undefined ? { dueAt: parseNullableIso(flags.due) } : {}),
          ...(allDay !== undefined ? { allDay } : {}),
          ...(flags.status ? { status: String(flags.status) } : {}),
          ...(flags.priority ? { priority: String(flags.priority) } : {}),
          ...threadPatch,
          ...(remind !== undefined ? { remindBeforeMinutes: remind } : {})
        })
      } else if (sub === 'delete') {
        const id = Number(positional[2])
        if (!Number.isInteger(id) || id <= 0) throw new Error('用法: calendar delete <id>')
        output = await callMcpTool('calendar_manage', { operation: 'delete', id })
      } else {
        throw new Error(`未知 calendar 子命令: ${sub}（支持 list | create | update | delete）`)
      }
      break
    }

    case 'call': {
      const toolName = positional[1]
      if (!toolName) throw new Error("用法: call <toolName> '<jsonArgs>'")
      const rawJson = positional[2] || '{}'
      const parsed = JSON.parse(rawJson)
      output = await callMcpTool(toolName, parsed)
      break
    }

    default:
      throw new Error(`未知命令: ${cmd}（运行 --help 查看所有命令）`)
  }

  console.log(typeof output === 'string' ? output : JSON.stringify(output, null, 2))
}

function isDirectCliRun() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
  } catch {
    return fileURLToPath(import.meta.url) === resolve(process.argv[1])
  }
}

if (isDirectCliRun()) {
  main().catch((err) => {
    console.error(`[mailcraft cli] ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  })
}
