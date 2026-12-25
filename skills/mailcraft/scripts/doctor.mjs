#!/usr/bin/env node
import { statSync } from 'node:fs'
import { join } from 'node:path'

import { checkSkillUpdate, mailcraftFetch } from './lib/auth.mjs'
import { inspectClients } from './lib/clients.mjs'
import {
  CREDENTIALS_PATH,
  readCredentials,
  readManifest,
  SKILL_ROOT
} from './lib/config.mjs'

async function main() {
  const args = new Set(process.argv.slice(2))
  const forceUpdateCheck = args.has('--check-update') || args.has('--force')
  const manifest = readManifest()
  const creds = readCredentials()

  const report = {
    ok: true,
    nodeVersion: process.version,
    skill: {
      name: manifest.name,
      version: manifest.version,
      root: SKILL_ROOT,
      updateScript: join(SKILL_ROOT, 'scripts', 'update.mjs')
    },
    credentials: {
      present: Boolean(creds),
      path: CREDENTIALS_PATH,
      url: creds?.url || null,
      authType: creds?.authType || null,
      expiresAt: creds?.expiresAt || null,
      modeOctal: null
    },
    serverHealth: null,
    authCheck: null,
    mcpClients: inspectClients(),
    update: null
  }

  if (creds) {
    try {
      const st = statSync(CREDENTIALS_PATH)
      report.credentials.modeOctal = `0${(st.mode & 0o777).toString(8)}`
    } catch {
      // ignore
    }

    try {
      const healthRes = await fetch(`${creds.url}/api/health`)
      const healthBody = await healthRes.json().catch(() => null)
      report.serverHealth = { ok: healthRes.ok && Boolean(healthBody?.ok), status: healthRes.status, body: healthBody }
      if (!report.serverHealth.ok) report.ok = false
    } catch (err) {
      report.serverHealth = { ok: false, error: err instanceof Error ? err.message : String(err) }
      report.ok = false
    }

    try {
      const { response } = await mailcraftFetch('/api/v1/accounts')
      const body = await response.json().catch(() => null)
      if (response.ok) {
        const list = Array.isArray(body?.accounts) ? body.accounts : []
        report.authCheck = {
          ok: true,
          mailboxCount: list.length,
          mailboxes: list.map((a) => ({ id: a.id, email: a.email, status: a.status }))
        }
      } else {
        report.authCheck = { ok: false, status: response.status, error: body?.error || response.statusText }
        report.ok = false
      }
    } catch (err) {
      report.authCheck = { ok: false, error: err instanceof Error ? err.message : String(err) }
      report.ok = false
    }
  } else {
    report.ok = false
    report.nextStep = `node "${join(SKILL_ROOT, 'scripts', 'setup.mjs')}" login --url ${manifest.defaultServerUrl || 'https://mailcraft.jjaitech.com'}`
  }

  try {
    report.update = await checkSkillUpdate({ baseUrl: creds?.url, force: forceUpdateCheck })
  } catch (err) {
    report.update = { error: err instanceof Error ? err.message : String(err) }
  }

  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) {
    process.exitCode = 1
  }
}

main().catch((err) => {
  console.error(`[mailcraft doctor] ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
