# MailCraft Agent Skills

Official open-source AI Agent Skill package for [MailCraft](https://mailcraft.jjaitech.com) — unify personal mailboxes (QQ, 163, Gmail, iCloud, corporate IMAP/POP3) for Claude Code, OpenAI Codex, Cursor, Windsurf, WorkBuddy, Antigravity, and other MCP-compatible agents.

## Install (Recommended)

```bash
npx skills add Symplify62/mailcraft-skills -g -y
```

Or install directly from any MailCraft server (no GitHub access required):

```bash
curl -fsSL https://mailcraft.jjaitech.com/api/agent/skill/install.mjs | node - --url https://mailcraft.jjaitech.com
```

## Quick Connect (Zero-Secret Browser OAuth Login)

After installing the skill, ask your AI agent (or run in terminal):

```bash
node ~/.agents/skills/mailcraft/scripts/setup.mjs login --url https://mailcraft.jjaitech.com
```

What this does:
1. Opens your MailCraft authorization page in the browser (OAuth 2.1 + PKCE S256).
2. Saves credentials in `~/.config/mailcraft/credentials.json` (`0600`) — **never writes tokens into `mcp.json` or chat logs**.
3. Auto-configures detected local clients (Claude Code, Codex, Cursor, WorkBuddy, Antigravity, Windsurf, Claude Desktop) with the bundled auto-refreshing stdio MCP bridge.

## Keep Updated

```bash
npx skills update
# or direct fast update from your MailCraft server (preserves credentials):
node ~/.agents/skills/mailcraft/scripts/update.mjs
```

## Current Version

- **Version**: `v1.2.1`
- **Skill Directory**: [`skills/mailcraft/`](skills/mailcraft/)

### Changelog
- v1.2.1: Security and CLI hardening — HTML-escape OAuth callback pages, enforce fail-closed SHA-256 verification and temp-dir cleanup during install/update, fix TOML multiline array cleanup in Codex config, sanitize downloaded attachment filenames against dotfiles/path traversal, accept leading `--` values in CLI arguments, and support `--all-day=false` / `--no-all-day` in calendar commands.
- v1.2.0: Add MailCraft Calendar & To-Do integration (29 MCP tools total): calendar_list & calendar_manage MCP tools (full-account tokens), CLI `calendar list|create|update|delete` subcommands, `calendar_items` read-only SQL schema & morning-briefing workflow, pending_approval outbox cancellation support, and security/reliability fixes across server & CLI.
- v1.1.0: Full MailCraft workspace control for AI Agents (26 MCP tools, 8 scopes including mail:workspace): attachment upload (POST /api/v1/attachments + CLI --attach) & zero-copy forwarding (sourceAttachments), signature injection (--signature) & signature CRUD, drafts list/delete, outbox list/cancel (approve/send-now stay human-only), bulk organize & trash/spam, virtual folders & rules management, AGENTS.md/memories/proposals management, AI automations CRUD & run-now, and manual mailbox sync.
- v1.0.2: Enforce multi-account sender confirmation (ACCOUNT_SELECTION_REQUIRED) for new drafts/sends when >1 mailbox is authorized, return explicit fromEmail on draft/send responses, and document --account flag in CLI & skill rules.
- v1.0.1: Fix Windows OAuth browser launch (& query params), cross-process 401 refresh dedup, Codex TOML subtable cleanup, CommonJS curl|node bootstrap installer, staged backup/rollback in updater, MCP batch error replies, strict CLI missing-value checks, and updated SQL/resource docs.
- v1.0.0: Initial multi-file MailCraft Skill package with OAuth 2.1 browser login, auto-refreshing stdio MCP bridge, CLI fallback, doctor, self-updater, and workflow references.
