import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import { MCP_BRIDGE_PATH } from './config.mjs'

function getClaudeDesktopConfigPath() {
  const home = homedir()
  if (process.platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || join(home, 'AppData', 'Roaming')
    return join(appData, 'Claude', 'claude_desktop_config.json')
  }
  return join(home, '.config', 'Claude', 'claude_desktop_config.json')
}

export function getSupportedClients() {
  const home = homedir()
  return [
    {
      id: 'claude-code',
      label: 'Claude Code',
      format: 'json',
      detectPaths: [join(home, '.claude.json'), join(home, '.claude')],
      configPath: join(home, '.claude.json'),
      entry: { type: 'stdio', command: process.execPath, args: [MCP_BRIDGE_PATH] },
      reloadHint: '新开会话即可生效'
    },
    {
      id: 'codex',
      label: 'OpenAI Codex',
      format: 'codex-toml',
      detectPaths: [join(home, '.codex')],
      configPath: join(home, '.codex', 'config.toml'),
      reloadHint: '新开 Codex 会话即可生效'
    },
    {
      id: 'cursor',
      label: 'Cursor',
      format: 'json',
      detectPaths: [join(home, '.cursor')],
      configPath: join(home, '.cursor', 'mcp.json'),
      entry: { command: process.execPath, args: [MCP_BRIDGE_PATH] },
      reloadHint: '在 Cursor MCP 设置里点刷新或重启窗口生效'
    },
    {
      id: 'antigravity',
      label: 'Antigravity',
      format: 'json',
      detectPaths: [join(home, '.gemini', 'antigravity')],
      configPath: join(home, '.gemini', 'antigravity', 'mcp_config.json'),
      entry: { command: process.execPath, args: [MCP_BRIDGE_PATH] },
      reloadHint: '刷新 MCP 列表或新开会话生效'
    },
    {
      id: 'workbuddy',
      label: 'WorkBuddy',
      format: 'json',
      detectPaths: [join(home, '.workbuddy')],
      configPath: join(home, '.workbuddy', 'mcp.json'),
      entry: { command: process.execPath, args: [MCP_BRIDGE_PATH] },
      reloadHint: '刷新 WorkBuddy MCP 服务列表或重启生效'
    },
    {
      id: 'windsurf',
      label: 'Windsurf',
      format: 'json',
      detectPaths: [join(home, '.codeium', 'windsurf')],
      configPath: join(home, '.codeium', 'windsurf', 'mcp_config.json'),
      entry: { command: process.execPath, args: [MCP_BRIDGE_PATH] },
      reloadHint: '刷新 Windsurf MCP 配置生效'
    },
    {
      id: 'claude-desktop',
      label: 'Claude Desktop',
      format: 'json',
      detectPaths: [dirname(getClaudeDesktopConfigPath())],
      configPath: getClaudeDesktopConfigPath(),
      entry: { command: process.execPath, args: [MCP_BRIDGE_PATH] },
      reloadHint: '重启 Claude Desktop 后生效'
    }
  ]
}

function writeFileAtomicText(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.mailcraft-tmp.${process.pid}.${Date.now()}`
  writeFileSync(tmp, content, 'utf8')
  renameSync(tmp, filePath)
}

function upsertJsonMcpConfig(configPath, entry) {
  let obj = {}
  if (existsSync(configPath)) {
    const raw = readFileSync(configPath, 'utf8').trim()
    if (raw) {
      obj = JSON.parse(raw)
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error(`Existing JSON at ${configPath} is not an object`)
  }
  if (!obj.mcpServers || typeof obj.mcpServers !== 'object' || Array.isArray(obj.mcpServers)) {
    obj.mcpServers = {}
  }
  obj.mcpServers.mailcraft = entry
  writeFileAtomicText(configPath, `${JSON.stringify(obj, null, 2)}\n`)
}

function escapeTomlString(str) {
  return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

const CODEX_MAILCRAFT_SECTION_RE =
  /^\s*\[\s*mcp_servers\s*\.\s*(?:mailcraft|"mailcraft"|'mailcraft')(?:\s*\..+)?\s*\](?:\s*#.*)?$/

const TOML_TABLE_HEADER_RE =
  /^\s*\[\[?\s*(?:[A-Za-z0-9_-]+|"[^"\n]+"|'[^'\n]+')(?:\s*\.\s*(?:[A-Za-z0-9_-]+|"[^"\n]+"|'[^'\n]+'))*\s*\]\]?\s*(?:#.*)?$/

function upsertCodexTomlMcp(configPath) {
  const existing = existsSync(configPath) ? readFileSync(configPath, 'utf8') : ''
  const blockLines = [
    '[mcp_servers.mailcraft]',
    `command = "${escapeTomlString(process.execPath)}"`,
    `args = ["${escapeTomlString(MCP_BRIDGE_PATH)}"]`
  ]

  const lines = existing ? existing.replace(/\r\n/g, '\n').split('\n') : []
  const kept = []
  let insertAt = -1
  let skipping = false

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (TOML_TABLE_HEADER_RE.test(line)) {
      if (CODEX_MAILCRAFT_SECTION_RE.test(line)) {
        if (insertAt === -1) insertAt = kept.length
        skipping = true
        continue
      }
      skipping = false
    }
    if (!skipping) {
      kept.push(line)
    }
  }

  let nextText
  if (insertAt >= 0) {
    const before = kept.slice(0, insertAt)
    const after = kept.slice(insertAt)
    const merged = [...before, ...blockLines, ...(after.length > 0 ? ['', ...after] : [])]
    nextText = `${merged.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`
  } else {
    const trimmed = existing.replace(/\r\n/g, '\n').trimEnd()
    nextText = trimmed ? `${trimmed}\n\n${blockLines.join('\n')}\n` : `${blockLines.join('\n')}\n`
  }

  writeFileAtomicText(configPath, nextText)
}

function isClientConfigured(client) {
  if (!existsSync(client.configPath)) return false
  try {
    const raw = readFileSync(client.configPath, 'utf8')
    if (client.format === 'codex-toml') {
      return raw.split(/\r?\n/).some((line) => CODEX_MAILCRAFT_SECTION_RE.test(line))
    }
    const parsed = JSON.parse(raw)
    return Boolean(parsed?.mcpServers?.mailcraft)
  } catch {
    return false
  }
}

export function inspectClients() {
  return getSupportedClients().map((client) => ({
    id: client.id,
    label: client.label,
    detected: client.detectPaths.some((p) => existsSync(p)),
    configured: isClientConfigured(client),
    configPath: client.configPath,
    reloadHint: client.reloadHint
  }))
}

export function configureMcpClients({ requestedClients = ['auto'] } = {}) {
  const all = getSupportedClients()
  const isAuto = requestedClients.includes('auto')
  const wantedSet = new Set(requestedClients)
  const results = []

  for (const client of all) {
    const detected = client.detectPaths.some((p) => existsSync(p))
    if (isAuto ? !detected : !wantedSet.has(client.id)) {
      continue
    }
    try {
      if (client.format === 'codex-toml') {
        upsertCodexTomlMcp(client.configPath)
      } else {
        upsertJsonMcpConfig(client.configPath, client.entry)
      }
      results.push({
        id: client.id,
        label: client.label,
        ok: true,
        configPath: client.configPath,
        reloadHint: client.reloadHint
      })
    } catch (error) {
      results.push({
        id: client.id,
        label: client.label,
        ok: false,
        configPath: client.configPath,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  return results
}
