#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { mailcraftFetch } from './lib/auth.mjs'
import { readCredentials, readManifest } from './lib/config.mjs'

function parseCli(argv) {
  const positional = []
  const flags = {}
  const boolFlags = new Set(['unread', 'remote', 'help', 'raw'])
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i]
    if (!tok.startsWith('--')) {
      positional.push(tok)
      continue
    }
    const eq = tok.indexOf('=')
    if (eq > 2) {
      flags[tok.slice(2, eq)] = tok.slice(eq + 1)
      continue
    }
    const key = tok.slice(2)
    if (boolFlags.has(key)) {
      flags[key] = true
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      flags[key] = argv[i + 1]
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
  search [query] [--view inbox|unread|starred|sent|archive|spam|trash|all] [--account ID] [--folder ID] [--unread] [--remote] [--limit 20]
  read <threadId> [--max-chars 6000]
  fetch-body <messageId>
  attachment-text <messageId> <attachmentId>
  attachment-download <messageId> <attachmentId> [--out ./filename]
  draft --to "a@b.com" --subject "..." --body "..." [--account ID] [--cc "..."] [--thread ID] [--reply-to ID]
  send  --to "a@b.com" --subject "..." --body "..." [--account ID] [--cc "..."] [--bcc "..."] [--thread ID] [--reply-to ID]
  organize <threadId> <action> [--folder ID]
  sql "<SELECT ...>"
  spam-audit [--limit 30]
  contacts [query] [--limit 20]
  folders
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
      const safeName = String(signed.filename || `attachment-${attachmentId}.bin`).replace(/[/\\:*?"<>|]/g, '_')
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

    case 'draft':
    case 'send': {
      const to = splitList(flags.to)
      const subject = String(flags.subject ?? '')
      const bodyText = String(flags.body ?? '')
      if (!to || !subject || !bodyText) {
        throw new Error(`用法: ${cmd} --to "a@b.com" --subject "主题" --body "正文" [--account ID] [--thread ID]`)
      }
      const toolName = cmd === 'draft' ? 'mail_draft_upsert' : 'mail_send'
      output = await callMcpTool(toolName, {
        ...(flags.account ? { accountId: Number(flags.account) } : {}),
        ...(flags.thread ? { threadId: Number(flags.thread) } : {}),
        ...(flags['reply-to'] ? { replyToMessageId: Number(flags['reply-to']) } : {}),
        to,
        ...(splitList(flags.cc) ? { cc: splitList(flags.cc) } : {}),
        ...(cmd === 'send' && splitList(flags.bcc) ? { bcc: splitList(flags.bcc) } : {}),
        subject,
        bodyText,
        ...(flags.html ? { bodyHtml: String(flags.html) } : {}),
        ...(cmd === 'draft' && flags['draft-key'] ? { draftKey: String(flags['draft-key']) } : {})
      })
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

main().catch((err) => {
  console.error(`[mailcraft cli] ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
