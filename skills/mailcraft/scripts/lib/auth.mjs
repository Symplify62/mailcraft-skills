import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { closeSync, openSync, statSync, unlinkSync } from 'node:fs'
import http from 'node:http'
import { hostname } from 'node:os'

import { join } from 'node:path'

import {
  compareSemver,
  ensureConfigDir,
  normalizeBaseUrl,
  readCredentials,
  readManifest,
  readUpdateCache,
  REFRESH_LOCK_PATH,
  SKILL_ROOT,
  UPDATE_CHECK_TTL_MS,
  writeCredentials,
  writeUpdateCache
} from './config.mjs'

const REFRESH_BUFFER_MS = 90_000
const STALE_LOCK_MS = 15_000

let inFlightRefresh = null

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function sha256Base64Url(input) {
  return createHash('sha256').update(input, 'utf8').digest('base64url')
}

async function withRefreshLock(fn) {
  ensureConfigDir()
  let fd = null
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      fd = openSync(REFRESH_LOCK_PATH, 'wx', 0o600)
      break
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        try {
          const st = statSync(REFRESH_LOCK_PATH)
          if (Date.now() - st.mtimeMs > STALE_LOCK_MS) {
            unlinkSync(REFRESH_LOCK_PATH)
            continue
          }
        } catch {
          continue
        }
        await sleep(150)
        continue
      }
      throw err
    }
  }
  if (fd === null) {
    throw new Error('Timed out waiting for MailCraft token refresh lock')
  }
  try {
    return await fn()
  } finally {
    try {
      closeSync(fd)
    } catch {
      // ignore
    }
    try {
      unlinkSync(REFRESH_LOCK_PATH)
    } catch {
      // ignore
    }
  }
}

export function openBrowserUrl(url) {
  try {
    let cmd
    let args
    if (process.platform === 'darwin') {
      cmd = 'open'
      args = [url]
    } else if (process.platform === 'win32') {
      // Avoid cmd /c start which splits OAuth query strings on '&'
      cmd = 'rundll32.exe'
      args = ['url.dll,FileProtocolHandler', url]
    } else {
      cmd = 'xdg-open'
      args = [url]
    }
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true })
    child.unref()
    return true
  } catch {
    return false
  }
}

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function renderCallbackHtml({ ok, title, detail }) {
  const accent = ok ? '#059669' : '#dc2626'
  const safeTitle = escapeHtml(title)
  const safeDetail = escapeHtml(detail)
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle} - MailCraft</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f8fafc; color: #0f172a; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; }
    .card { max-width: 440px; width: 100%; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px; box-shadow: 0 4px 20px rgba(15, 23, 42, 0.06); }
    .dot { width: 10px; height: 10px; border-radius: 999px; background: ${accent}; display: inline-block; margin-right: 8px; }
    h1 { font-size: 18px; margin: 0 0 8px; display: flex; align-items: center; }
    p { font-size: 14px; line-height: 1.6; color: #475569; margin: 0; }
  </style>
</head>
<body>
  <div class="card">
    <h1><span class="dot"></span>${safeTitle}</h1>
    <p>${safeDetail}</p>
  </div>
</body>
</html>`
}

/**
 * Interactive OAuth 2.1 + PKCE S256 + RFC 7591 DCR browser login.
 * Tokens are received directly on 127.0.0.1 and saved to ~/.config/mailcraft/credentials.json (0600).
 */
export async function browserOAuthLogin({
  baseUrl,
  clientName,
  scopes = 'mail:read mail:search_remote mail:sql_read mail:attachment_download mail:draft mail:organize mail:send mail:workspace',
  openBrowser = true,
  timeoutSec = 240,
  onAuthUrl
}) {
  const url = normalizeBaseUrl(baseUrl)
  const label = (clientName || `MailCraft Agent (${hostname()})`).slice(0, 90)
  const codeVerifier = randomBytes(32).toString('base64url')
  const codeChallenge = sha256Base64Url(codeVerifier)
  const state = randomBytes(16).toString('hex')

  let resolveCallback
  let rejectCallback
  const callbackPromise = new Promise((resolve, reject) => {
    resolveCallback = resolve
    rejectCallback = reject
  })

  const server = http.createServer((req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
      if (reqUrl.pathname !== '/callback') {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Not Found')
        return
      }
      const err = reqUrl.searchParams.get('error')
      const errDesc = reqUrl.searchParams.get('error_description')
      const code = reqUrl.searchParams.get('code')
      const returnedState = reqUrl.searchParams.get('state')

      if (err) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' })
        res.end(
          renderCallbackHtml({
            ok: false,
            title: '授权已取消或失败',
            detail: `${errDesc || err}。你可以关闭此页面。`
          })
        )
        rejectCallback(new Error(`OAuth authorization failed: ${errDesc || err}`))
        return
      }
      if (!code || returnedState !== state) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' })
        res.end(
          renderCallbackHtml({
            ok: false,
            title: '回调校验失败',
            detail: '缺少授权码或 state 不匹配，请回到终端重试。'
          })
        )
        rejectCallback(new Error('Invalid OAuth callback state or missing code'))
        return
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' })
      res.end(
        renderCallbackHtml({
          ok: true,
          title: 'MailCraft 授权成功',
          detail: '本地 AI 助手已收到安全凭据，正在自动完成配置。你可以关闭这个浏览器标签页了。'
        })
      )
      resolveCallback({ code })
    } catch (e) {
      rejectCallback(e)
    }
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })

  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  const redirectUri = `http://127.0.0.1:${port}/callback`

  const timer = setTimeout(() => {
    rejectCallback(new Error(`等待浏览器授权超时（${timeoutSec} 秒），请重新运行 setup.mjs login`))
  }, timeoutSec * 1000)
  timer.unref?.()

  try {
    const regRes = await fetch(`${url}/api/oauth/mcp/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: label,
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token']
      })
    })
    const regBody = await regRes.json().catch(() => null)
    if (!regRes.ok || !regBody?.client_id) {
      throw new Error(
        `OAuth 动态客户端注册失败 (HTTP ${regRes.status}): ${regBody?.error_description || regBody?.error || 'unknown error'}`
      )
    }

    const clientId = String(regBody.client_id)
    const authUrl = new URL(`${url}/oauth/authorize`)
    authUrl.searchParams.set('client_id', clientId)
    authUrl.searchParams.set('redirect_uri', redirectUri)
    authUrl.searchParams.set('response_type', 'code')
    authUrl.searchParams.set('state', state)
    authUrl.searchParams.set('code_challenge', codeChallenge)
    authUrl.searchParams.set('code_challenge_method', 'S256')
    authUrl.searchParams.set('resource', `${url}/api/mcp`)
    if (scopes) authUrl.searchParams.set('scope', scopes)

    const authUrlStr = authUrl.toString()
    let browserOpened = false
    if (openBrowser) {
      browserOpened = openBrowserUrl(authUrlStr)
    }
    if (typeof onAuthUrl === 'function') {
      onAuthUrl({ authUrl: authUrlStr, browserOpened })
    }

    const { code } = await callbackPromise

    const tokenRes = await fetch(`${url}/api/oauth/mcp/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code,
        client_id: clientId,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier
      })
    })
    const tokenBody = await tokenRes.json().catch(() => null)
    if (!tokenRes.ok || !tokenBody?.access_token) {
      throw new Error(
        `OAuth 令牌换取失败 (HTTP ${tokenRes.status}): ${tokenBody?.error_description || tokenBody?.error || 'unknown error'}`
      )
    }

    const expiresIn = Number(tokenBody.expires_in) || 3600
    const creds = {
      url,
      authType: 'oauth',
      clientId,
      clientName: label,
      accessToken: String(tokenBody.access_token),
      refreshToken: tokenBody.refresh_token ? String(tokenBody.refresh_token) : null,
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
      scope: String(tokenBody.scope || ''),
      updatedAt: new Date().toISOString()
    }
    writeCredentials(creds)
    return creds
  } finally {
    clearTimeout(timer)
    server.close()
    server.closeAllConnections?.()
  }
}

export async function savePatCredentials({ baseUrl, token }) {
  const url = normalizeBaseUrl(baseUrl)
  const cleanToken = String(token || '').trim()
  if (!cleanToken) {
    throw new Error('Missing --token value')
  }
  const manifest = readManifest()
  const res = await fetch(`${url}/api/v1/accounts`, {
    headers: {
      Authorization: `Bearer ${cleanToken}`,
      'X-MailCraft-Skill-Version': manifest.version || '1.0.0'
    }
  })
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new Error(
      `Token 验证失败 (HTTP ${res.status}): ${body?.error || res.statusText}`
    )
  }
  const creds = {
    url,
    authType: 'pat',
    token: cleanToken,
    updatedAt: new Date().toISOString()
  }
  writeCredentials(creds)
  return { creds, accountsPayload: await res.json().catch(() => null) }
}

async function refreshOAuthTokenLocked(expectedOldAccessToken) {
  return withRefreshLock(async () => {
    const latest = readCredentials()
    if (!latest || latest.authType !== 'oauth') {
      throw new Error('MailCraft OAuth credentials missing; please re-run setup.mjs login')
    }
    // Another process may have already refreshed while we waited for the lock
    const latestExpMs = latest.expiresAt ? Date.parse(latest.expiresAt) : 0
    if (
      latest.accessToken &&
      latest.accessToken !== expectedOldAccessToken &&
      latestExpMs > Date.now() + REFRESH_BUFFER_MS
    ) {
      return latest
    }
    if (!latest.refreshToken) {
      throw new Error('OAuth access token expired and no refresh_token is stored; please re-run setup.mjs login')
    }
    const res = await fetch(`${latest.url}/api/oauth/mcp/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'refresh_token',
        refresh_token: latest.refreshToken,
        client_id: latest.clientId || undefined
      })
    })
    const body = await res.json().catch(() => null)
    if (!res.ok || !body?.access_token) {
      throw new Error(
        `OAuth 令牌自动刷新失败 (HTTP ${res.status}): ${body?.error_description || body?.error || '请重新运行 setup.mjs login'}`
      )
    }
    const expiresIn = Number(body.expires_in) || 3600
    const nextCreds = {
      ...latest,
      accessToken: String(body.access_token),
      refreshToken: body.refresh_token ? String(body.refresh_token) : latest.refreshToken,
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
      scope: body.scope ? String(body.scope) : latest.scope,
      updatedAt: new Date().toISOString()
    }
    writeCredentials(nextCreds)
    return nextCreds
  })
}

export async function getValidCredentials({ forceRefresh = false, failedAccessToken = null } = {}) {
  const creds = readCredentials()
  if (!creds) {
    throw new Error(
      '尚未登录 MailCraft。请运行: node scripts/setup.mjs login --url https://mailcraft.jjaitech.com'
    )
  }
  if (creds.authType === 'pat') {
    if (!creds.token) throw new Error('Stored PAT credential is empty')
    return { creds, bearerToken: creds.token }
  }
  const expMs = creds.expiresAt ? Date.parse(creds.expiresAt) : 0
  if (
    forceRefresh &&
    failedAccessToken &&
    creds.accessToken &&
    creds.accessToken !== failedAccessToken &&
    expMs > Date.now() + REFRESH_BUFFER_MS
  ) {
    // Another process already rotated credentials on disk while our previous request was in flight
    return { creds, bearerToken: creds.accessToken }
  }
  if (!forceRefresh && creds.accessToken && expMs > Date.now() + REFRESH_BUFFER_MS) {
    return { creds, bearerToken: creds.accessToken }
  }
  if (!inFlightRefresh) {
    inFlightRefresh = refreshOAuthTokenLocked(failedAccessToken || creds.accessToken).finally(() => {
      inFlightRefresh = null
    })
  }
  const refreshed = await inFlightRefresh
  return { creds: refreshed, bearerToken: refreshed.accessToken }
}

export function recordServerVersionHeader(response, baseUrl) {
  const latest = response.headers.get('x-mailcraft-skill-latest')?.trim()
  if (!latest) return null
  const manifest = readManifest()
  const current = manifest.version || '1.0.0'
  const updateAvailable = compareSemver(latest, current) > 0
  writeUpdateCache({
    checkedAt: Date.now(),
    baseUrl,
    currentVersion: current,
    latestVersion: latest,
    updateAvailable
  })
  if (updateAvailable) {
    const updateScript = join(SKILL_ROOT, 'scripts', 'update.mjs')
    return `发现新版 MailCraft Skill v${latest}（当前 v${current}），可运行 node "${updateScript}" 或 npx skills update 原地升级（不会丢失登录态）。`
  }
  return null
}

export async function mailcraftFetch(pathOrUrl, init = {}) {
  const manifest = readManifest()
  const skillVersion = manifest.version || '1.0.0'

  const runOnce = async (forceRefresh, failedAccessToken = null) => {
    const { creds, bearerToken } = await getValidCredentials({ forceRefresh, failedAccessToken })
    const fullUrl = /^https?:\/\//i.test(pathOrUrl)
      ? pathOrUrl
      : `${creds.url}${pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`}`
    const headers = new Headers(init.headers || {})
    headers.set('Authorization', `Bearer ${bearerToken}`)
    headers.set('X-MailCraft-Skill-Version', skillVersion)
    const response = await fetch(fullUrl, { ...init, headers })
    return { response, creds, bearerToken }
  }

  let { response, creds, bearerToken } = await runOnce(false)
  if (response.status === 401 && creds.authType === 'oauth') {
    ;({ response, creds } = await runOnce(true, bearerToken))
  }
  recordServerVersionHeader(response, creds.url)
  return { response, creds }
}

export async function checkSkillUpdate({ baseUrl, force = false } = {}) {
  const manifest = readManifest()
  const currentVersion = manifest.version || '1.0.0'
  const creds = readCredentials()
  const url = normalizeBaseUrl(baseUrl || creds?.url || manifest.defaultServerUrl || 'https://mailcraft.jjaitech.com')

  if (!force) {
    const cached = readUpdateCache()
    if (
      cached &&
      cached.baseUrl === url &&
      cached.currentVersion === currentVersion &&
      Date.now() - Number(cached.checkedAt || 0) < UPDATE_CHECK_TTL_MS
    ) {
      return cached
    }
  }

  const res = await fetch(`${url}/api/agent/skill/manifest.json`, {
    headers: { 'X-MailCraft-Skill-Version': currentVersion }
  })
  if (!res.ok) {
    throw new Error(`Failed to fetch remote skill manifest (HTTP ${res.status})`)
  }
  const remote = await res.json()
  const latestVersion = String(remote.version || currentVersion)
  const result = {
    checkedAt: Date.now(),
    baseUrl: url,
    currentVersion,
    latestVersion,
    updateAvailable: compareSemver(latestVersion, currentVersion) > 0,
    sha256: remote.sha256 || null,
    bundleUrl: remote.bundleUrl || `${url}/api/agent/skill/bundle.tar.gz`,
    githubRepo: remote.githubRepo || manifest.githubRepo || 'Symplify62/mailcraft-skills',
    npxCommand: remote.npxCommand || `npx skills add ${manifest.githubRepo || 'Symplify62/mailcraft-skills'} -g -y`,
    changelog: Array.isArray(remote.changelog) ? remote.changelog : []
  }
  writeUpdateCache(result)
  return result
}
