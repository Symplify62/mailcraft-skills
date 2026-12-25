# Supported Local Clients & MCP Configuration

## Zero-Secret Stdio Bridge Design
`scripts/setup.mjs` registers `scripts/mcp-bridge.mjs` as a local stdio MCP server using the absolute path of the current `node` binary (`process.execPath`), so GUI apps on macOS/Windows work even when Node is managed by `nvm`/`fnm`/`volta`.

**No token is written into any client config file.** All credentials live solely in `~/.config/mailcraft/credentials.json` (`0600`), and OAuth access tokens auto-refresh transparently.

## Auto-Detected Client Config Paths

| Client | Config File | Reload Behavior |
| --- | --- | --- |
| Claude Code | `~/.claude.json` (`mcpServers.mailcraft`) | Effective in next session |
| OpenAI Codex | `~/.codex/config.toml` (`[mcp_servers.mailcraft]`) | Effective in next session |
| Cursor | `~/.cursor/mcp.json` (`mcpServers.mailcraft`) | Refresh MCP in Cursor Settings or reload window |
| Antigravity | `~/.gemini/antigravity/mcp_config.json` (`mcpServers.mailcraft`) | Refresh MCP servers or open new chat |
| WorkBuddy | `~/.workbuddy/mcp.json` (`mcpServers.mailcraft`) | Refresh WorkBuddy MCP list or restart |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` (`mcpServers.mailcraft`) | Refresh MCP config |
| Claude Desktop | `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) | Restart Claude Desktop |

To register only specific clients:
```bash
node <SKILL_DIR>/scripts/setup.mjs configure-mcp --clients claude-code,cursor
```

## Clients That Do Not Auto-Reload Mid-Session
Right after running `setup.mjs`, you do **not** have to make the user restart before completing their first email task — use `scripts/mailcraft-cli.mjs` immediately in the current turn.

## Web-Only Clients (ChatGPT / Claude.ai)
Web clients cannot run local stdio scripts. They connect directly to MailCraft's Remote Streamable HTTP MCP URL (`https://<your-mailcraft-host>/api/mcp`) using built-in OAuth 2.1 + PKCE discovery (`/.well-known/oauth-protected-resource`).
