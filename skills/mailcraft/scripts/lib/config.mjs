import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))

export const SKILL_ROOT = resolve(__dirname, '../..')
export const MANIFEST_PATH = join(SKILL_ROOT, 'manifest.json')
export const MCP_BRIDGE_PATH = join(SKILL_ROOT, 'scripts', 'mcp-bridge.mjs')
export const CONFIG_DIR = process.env.MAILCRAFT_CONFIG_DIR
  ? resolve(process.env.MAILCRAFT_CONFIG_DIR)
  : join(homedir(), '.config', 'mailcraft')
export const CREDENTIALS_PATH = join(CONFIG_DIR, 'credentials.json')
export const UPDATE_CACHE_PATH = join(CONFIG_DIR, 'update-check.json')
export const REFRESH_LOCK_PATH = join(CONFIG_DIR, '.refresh.lock')
export const UPDATE_CHECK_TTL_MS = 24 * 60 * 60 * 1000

export function readManifest() {
  try {
    return JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))
  } catch {
    return {
      name: 'mailcraft',
      version: '1.0.0',
      githubRepo: 'Symplify62/mailcraft-skills',
      defaultServerUrl: 'https://mailcraft.jjaitech.com',
      changelog: []
    }
  }
}

export function normalizeBaseUrl(raw) {
  const input = String(raw || '').trim()
  if (!input) {
    throw new Error('Missing MailCraft server URL (e.g. https://mailcraft.jjaitech.com)')
  }
  const withProto = /^https?:\/\//i.test(input) ? input : `https://${input}`
  const parsed = new URL(withProto)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`)
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, '')
}

export function ensureConfigDir() {
  mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 })
  try {
    chmodSync(CONFIG_DIR, 0o700)
  } catch {
    // ignore on platforms without POSIX chmod
  }
}

export function writeJsonAtomic(filePath, data, mode = 0o600) {
  ensureConfigDir()
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', mode })
  try {
    chmodSync(tmpPath, mode)
  } catch {
    // ignore on Windows
  }
  renameSync(tmpPath, filePath)
  try {
    chmodSync(filePath, mode)
  } catch {
    // ignore on Windows
  }
}

export function readCredentials() {
  if (!existsSync(CREDENTIALS_PATH)) return null
  try {
    const parsed = JSON.parse(readFileSync(CREDENTIALS_PATH, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || !parsed.url) return null
    return parsed
  } catch {
    return null
  }
}

export function writeCredentials(creds) {
  writeJsonAtomic(CREDENTIALS_PATH, creds, 0o600)
}

export function deleteCredentials() {
  if (existsSync(CREDENTIALS_PATH)) {
    unlinkSync(CREDENTIALS_PATH)
    return true
  }
  return false
}

export function readUpdateCache() {
  if (!existsSync(UPDATE_CACHE_PATH)) return null
  try {
    return JSON.parse(readFileSync(UPDATE_CACHE_PATH, 'utf8'))
  } catch {
    return null
  }
}

export function writeUpdateCache(data) {
  try {
    writeJsonAtomic(UPDATE_CACHE_PATH, data, 0o600)
  } catch {
    // non-fatal
  }
}

export function compareSemver(a, b) {
  const pa = String(a || '0.0.0')
    .replace(/^v/i, '')
    .split('-')[0]
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0)
  const pb = String(b || '0.0.0')
    .replace(/^v/i, '')
    .split('-')[0]
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] ?? 0) > (pb[i] ?? 0)) return 1
    if ((pa[i] ?? 0) < (pb[i] ?? 0)) return -1
  }
  return 0
}
