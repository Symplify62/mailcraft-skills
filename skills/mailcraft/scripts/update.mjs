#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { checkSkillUpdate } from './lib/auth.mjs'
import { CREDENTIALS_PATH, readCredentials, readManifest, SKILL_ROOT } from './lib/config.mjs'
import { extractTarGzBuffer } from './lib/tar.mjs'

function parseArgs(argv) {
  const flags = {}
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i]
    if (!tok.startsWith('--')) continue
    const eq = tok.indexOf('=')
    if (eq > 2) {
      flags[tok.slice(2, eq)] = tok.slice(eq + 1)
    } else if (['force', 'check', 'via-npx', 'help'].includes(tok.slice(2))) {
      flags[tok.slice(2)] = true
    } else if (i + 1 < argv.length) {
      flags[tok.slice(2)] = argv[i + 1]
      i += 1
    }
  }
  return flags
}

async function main() {
  const flags = parseArgs(process.argv.slice(2))
  if (flags.help) {
    console.log(`MailCraft Skill Updater

用法:
  node update.mjs [--url https://mailcraft.jjaitech.com] [--check] [--force] [--via-npx]
`)
    return
  }

  if (flags['via-npx']) {
    const res = spawnSync('npx', ['--yes', 'skills', 'update'], { stdio: 'inherit' })
    process.exit(res.status ?? 0)
  }

  const manifest = readManifest()
  const creds = readCredentials()
  const baseUrl = flags.url || creds?.url || manifest.defaultServerUrl || 'https://mailcraft.jjaitech.com'
  const info = await checkSkillUpdate({ baseUrl, force: true })

  if (flags.check) {
    console.log(JSON.stringify(info, null, 2))
    return
  }

  if (!info.updateAvailable && !flags.force) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          updated: false,
          currentVersion: info.currentVersion,
          latestVersion: info.latestVersion,
          message: `当前已是最新版本 v${info.currentVersion}`
        },
        null,
        2
      )
    )
    return
  }

  const bundleUrl = info.bundleUrl || `${info.baseUrl}/api/agent/skill/bundle.tar.gz`
  const dlRes = await fetch(bundleUrl)
  if (!dlRes.ok) {
    throw new Error(`下载 Skill 更新包失败 (HTTP ${dlRes.status}): ${bundleUrl}`)
  }
  const gzipBuf = Buffer.from(await dlRes.arrayBuffer())
  if (!info.sha256 || !/^[a-f0-9]{64}$/i.test(String(info.sha256))) {
    throw new Error('远端清单缺少有效的 SHA-256 校验值，已拒绝安装')
  }
  const actualSha = createHash('sha256').update(gzipBuf).digest('hex')
  if (actualSha !== String(info.sha256).toLowerCase()) {
    throw new Error(`SHA-256 校验失败：期望 ${info.sha256}，实际 ${actualSha}`)
  }

  const stageDir = mkdtempSync(join(tmpdir(), 'mailcraft-skill-update-'))
  const backupDir = mkdtempSync(join(tmpdir(), 'mailcraft-skill-backup-'))
  try {
    const extracted = extractTarGzBuffer(gzipBuf, stageDir)
    if (!existsSync(join(stageDir, 'SKILL.md')) || !existsSync(join(stageDir, 'manifest.json'))) {
      throw new Error('下载的 Skill 包结构不完整（缺少 SKILL.md 或 manifest.json）')
    }

    // Back up current managed entries before swapping so any copy failure rolls back cleanly
    for (const entry of readdirSync(SKILL_ROOT)) {
      if (entry === '.git') continue
      cpSync(join(SKILL_ROOT, entry), join(backupDir, entry), { recursive: true, force: true })
    }

    try {
      for (const entry of readdirSync(SKILL_ROOT)) {
        if (entry === '.git') continue
        rmSync(join(SKILL_ROOT, entry), { recursive: true, force: true })
      }
      cpSync(stageDir, SKILL_ROOT, { recursive: true, force: true })
    } catch (swapErr) {
      for (const entry of readdirSync(SKILL_ROOT)) {
        if (entry === '.git') continue
        rmSync(join(SKILL_ROOT, entry), { recursive: true, force: true })
      }
      cpSync(backupDir, SKILL_ROOT, { recursive: true, force: true })
      throw swapErr
    }

    // Ensure top-level scripts remain executable
    const scriptsDir = join(SKILL_ROOT, 'scripts')
    if (existsSync(scriptsDir)) {
      for (const name of readdirSync(scriptsDir)) {
        if (name.endsWith('.mjs')) {
          try {
            chmodSync(join(scriptsDir, name), 0o755)
          } catch {
            // ignore on Windows
          }
        }
      }
    }

    const updatedManifest = readManifest()
    console.log(
      JSON.stringify(
        {
          ok: true,
          updated: true,
          fromVersion: info.currentVersion,
          toVersion: updatedManifest.version,
          filesUpdated: extracted.length,
          skillRoot: SKILL_ROOT,
          credentialsPreserved: CREDENTIALS_PATH,
          changelog: updatedManifest.changelog || info.changelog || []
        },
        null,
        2
      )
    )
  } finally {
    rmSync(stageDir, { recursive: true, force: true })
    rmSync(backupDir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error(`[mailcraft update] ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
