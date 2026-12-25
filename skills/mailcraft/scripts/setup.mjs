#!/usr/bin/env node
import { join } from 'node:path'

import { browserOAuthLogin, mailcraftFetch, savePatCredentials } from './lib/auth.mjs'
import { configureMcpClients } from './lib/clients.mjs'
import {
  CREDENTIALS_PATH,
  deleteCredentials,
  readManifest,
  SKILL_ROOT
} from './lib/config.mjs'

function parseArgs(argv) {
  const positional = []
  const flags = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) {
      positional.push(token)
      continue
    }
    const eqIdx = token.indexOf('=')
    if (eqIdx > 2) {
      flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1)
      continue
    }
    const key = token.slice(2)
    if (key === 'no-mcp' || key === 'no-open' || key === 'json' || key === 'help') {
      flags[key] = true
    } else if (i + 1 < argv.length) {
      flags[key] = argv[i + 1]
      i += 1
    } else {
      flags[key] = true
    }
  }
  return { positional, flags }
}

function printHelp() {
  const manifest = readManifest()
  console.log(`MailCraft Skill Setup (v${manifest.version})

用法:
  node setup.mjs login --url https://mailcraft.jjaitech.com [--name "客户端名"] [--clients auto|claude-code,cursor,codex,antigravity,windsurf,claude-desktop] [--no-mcp] [--no-open]
  node setup.mjs init  --url https://mailcraft.jjaitech.com --token mc_pat_... [--clients auto|...] [--no-mcp]
  node setup.mjs configure-mcp [--clients auto|...]
  node setup.mjs logout
`)
}

async function verifyAuthorizedMailboxes() {
  const { response } = await mailcraftFetch('/api/v1/accounts')
  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(`验证授权邮箱失败 (HTTP ${response.status}): ${payload?.error || response.statusText}`)
  }
  return Array.isArray(payload?.accounts) ? payload.accounts : []
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2))
  const cmd = positional[0] || 'login'
  if (flags.help || cmd === 'help') {
    printHelp()
    return
  }

  const manifest = readManifest()
  const baseUrl = String(flags.url || manifest.defaultServerUrl || 'https://mailcraft.jjaitech.com')
  const requestedClients = String(flags.clients || 'auto')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

  if (cmd === 'logout') {
    const removed = deleteCredentials()
    console.log(JSON.stringify({ ok: true, action: 'logout', removed, credentialsPath: CREDENTIALS_PATH }, null, 2))
    return
  }

  if (cmd === 'configure-mcp') {
    const mcpResults = configureMcpClients({ requestedClients })
    console.log(JSON.stringify({ ok: true, action: 'configure-mcp', clients: mcpResults }, null, 2))
    return
  }

  let authMode
  let scope = ''
  if (cmd === 'login') {
    const creds = await browserOAuthLogin({
      baseUrl,
      clientName: typeof flags.name === 'string' ? flags.name : undefined,
      openBrowser: !flags['no-open'],
      timeoutSec: Number(flags.timeout) || 240,
      onAuthUrl: ({ authUrl, browserOpened }) => {
        console.error(
          browserOpened
            ? `[mailcraft] 已在浏览器打开授权页，请在浏览器中点击「同意授权」：\n${authUrl}`
            : `[mailcraft] 请在浏览器中打开以下链接并点击「同意授权」：\n${authUrl}`
        )
      }
    })
    authMode = 'oauth'
    scope = creds.scope || ''
  } else if (cmd === 'init') {
    const token = String(flags.token || process.env.MAILCRAFT_TOKEN || '').trim()
    if (!token) {
      throw new Error('init 模式需要传入 --token mc_pat_... 或设置环境变量 MAILCRAFT_TOKEN')
    }
    await savePatCredentials({ baseUrl, token })
    authMode = 'pat'
  } else {
    throw new Error(`未知子命令：${cmd}。支持 login / init / configure-mcp / logout`)
  }

  const accounts = await verifyAuthorizedMailboxes()
  const mcpResults = flags['no-mcp'] ? [] : configureMcpClients({ requestedClients })

  const summary = {
    ok: true,
    skillVersion: manifest.version,
    url: baseUrl.replace(/\/+$/, ''),
    authType: authMode,
    scope: scope || undefined,
    credentialsPath: CREDENTIALS_PATH,
    mailboxes: accounts.map((a) => ({
      id: a.id,
      name: a.name,
      email: a.email,
      status: a.status
    })),
    mcpClientsConfigured: mcpResults,
    cliPath: join(SKILL_ROOT, 'scripts', 'mailcraft-cli.mjs'),
    note:
      mcpResults.length > 0
        ? '已自动写入 MCP 配置（不含明文密钥）。如果当前客户端需重启才加载新 MCP，期间可直接用 mailcraft-cli.mjs 立即操作邮箱。'
        : '凭据已就绪，可直接运行 mailcraft-cli.mjs 或手动添加 mcp-bridge.mjs 作为 stdio MCP。'
  }

  console.log(JSON.stringify(summary, null, 2))
}

main().catch((err) => {
  console.error(`[mailcraft setup] ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
