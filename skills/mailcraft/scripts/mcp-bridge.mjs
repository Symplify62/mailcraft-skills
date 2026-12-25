#!/usr/bin/env node
/**
 * MailCraft Stdio <-> Remote HTTP MCP Bridge
 *
 * - Speaks standard JSON-RPC 2.0 over stdio (compatible with Claude Code, Codex, Cursor,
 *   Windsurf, Antigravity, Claude Desktop, WorkBuddy, etc.)
 * - Reads credentials from ~/.config/mailcraft/credentials.json (zero secrets in mcp.json)
 * - Automatically refreshes rotating OAuth 2.1 tokens before expiry / on 401
 * - Sends X-MailCraft-Skill-Version and surfaces remote skill update notices once per session
 */

import readline from 'node:readline'

import { mailcraftFetch } from './lib/auth.mjs'
import { compareSemver, readManifest, SKILL_ROOT } from './lib/config.mjs'
import { join } from 'node:path'

const manifest = readManifest()
const currentVersion = manifest.version || '1.0.0'
const updateScriptPath = join(SKILL_ROOT, 'scripts', 'update.mjs')

let negotiatedProtocolVersion = '2025-06-18'
let updateNoticeEmitted = false

function writeStdoutJson(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`)
}

function makeRpcError(id, code, message) {
  return {
    jsonrpc: '2.0',
    id: id !== undefined ? id : null,
    error: { code, message }
  }
}

function maybeInjectUpdateNotice(method, rpcResponse, latestVersion) {
  if (!latestVersion || updateNoticeEmitted || compareSemver(latestVersion, currentVersion) <= 0) {
    return rpcResponse
  }
  const notice = `MailCraft Skill update available: v${latestVersion} (installed v${currentVersion}). Run: node "${updateScriptPath}" or "npx skills update" (credentials are preserved).`

  if (method === 'initialize' && rpcResponse?.result && typeof rpcResponse.result === 'object') {
    updateNoticeEmitted = true
    const base = typeof rpcResponse.result.instructions === 'string' ? rpcResponse.result.instructions : ''
    rpcResponse.result.instructions = base ? `${base}\n\n[UPDATE NOTICE] ${notice}` : `[UPDATE NOTICE] ${notice}`
    return rpcResponse
  }

  if (method === 'tools/call' && rpcResponse?.result && typeof rpcResponse.result === 'object') {
    updateNoticeEmitted = true
    if (Array.isArray(rpcResponse.result.content)) {
      rpcResponse.result.content.push({
        type: 'text',
        text: `\n[_notice] ${notice}`
      })
    }
    if (rpcResponse.result.structuredContent && typeof rpcResponse.result.structuredContent === 'object') {
      rpcResponse.result.structuredContent._notice = notice
    }
    return rpcResponse
  }

  return rpcResponse
}

async function forwardPayload(msg) {
  const isBatch = Array.isArray(msg)
  const method = !isBatch && msg && typeof msg === 'object' ? msg.method : undefined
  const id = !isBatch && msg && typeof msg === 'object' ? msg.id : undefined

  const emitErrorForPayload = (code, message) => {
    if (isBatch) {
      const batchErrors = msg
        .filter((item) => item && typeof item === 'object' && item.id !== undefined)
        .map((item) => makeRpcError(item.id, code, message))
      if (batchErrors.length > 0) {
        writeStdoutJson(batchErrors)
      }
    } else if (id !== undefined) {
      writeStdoutJson(makeRpcError(id, code, message))
    }
  }

  if (method === 'initialize' && typeof msg.params?.protocolVersion === 'string') {
    negotiatedProtocolVersion = msg.params.protocolVersion
  }

  try {
    const { response } = await mailcraftFetch('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'MCP-Protocol-Version': negotiatedProtocolVersion
      },
      body: JSON.stringify(msg)
    })

    const protoHeader = response.headers.get('mcp-protocol-version')?.trim()
    if (protoHeader) negotiatedProtocolVersion = protoHeader
    const latestVersion = response.headers.get('x-mailcraft-skill-latest')?.trim() || ''

    if (response.status === 202 || response.status === 204) {
      return
    }

    const text = await response.text()
    if (!text.trim()) return

    let body
    try {
      body = JSON.parse(text)
    } catch {
      emitErrorForPayload(-32603, `MailCraft returned non-JSON (HTTP ${response.status})`)
      return
    }

    if (!response.ok) {
      const errMsg =
        body?.error?.message ||
        body?.error ||
        `MailCraft HTTP ${response.status}${response.status === 401 ? ' (run setup.mjs login to re-authenticate)' : ''}`
      emitErrorForPayload(-32001, String(errMsg))
      return
    }

    if (!isBatch) {
      body = maybeInjectUpdateNotice(method, body, latestVersion)
    }
    writeStdoutJson(body)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`[mailcraft mcp-bridge] ${message}`)
    emitErrorForPayload(-32000, message)
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity
})

rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let parsed
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    writeStdoutJson(makeRpcError(null, -32700, 'Parse error: invalid JSON'))
    return
  }
  void forwardPayload(parsed)
})
