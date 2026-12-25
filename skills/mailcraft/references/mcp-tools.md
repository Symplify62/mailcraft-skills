# MailCraft MCP Tools & Resources Reference

MailCraft exposes **14 scoped MCP tools** and **2 MCP resources** via `POST /api/mcp` (bridged automatically by `scripts/mcp-bridge.mjs` or callable via `scripts/mailcraft-cli.mjs`).

## Read & Discovery Tools

| Tool | Required Scope | Key Arguments | Purpose |
| --- | --- | --- | --- |
| `mail_list_accounts` | `mail:read` | `{}` | List authorized mailboxes, provider types, folders, and last sync times. |
| `mail_search` | `mail:read` | `{ q?, view?, accountId?, virtualFolderId?, unreadOnly?, limit?, offset? }` | Local FTS5 full-text search across subject, participants, body, and attachment names. `view`: `inbox\|unread\|starred\|sent\|archive\|spam\|trash\|all`. |
| `mail_search_remote` | `mail:search_remote` | `{ q, accountId?, limit? }` | Search upstream IMAP/Gmail servers for older history not yet synced locally and pull matches in. |
| `mail_read_thread` | `mail:read` | `{ threadId, maxBodyCharsPerMessage? }` | Read full messages, participants, and attachment IDs in a thread. Auto-hydrates stub bodies when needed. |
| `mail_fetch_remote_body` | `mail:read` | `{ messageId }` | Fetch the full body of a specific older message (`bodyState` is `stub` or `evicted`) from upstream IMAP/Gmail. |
| `mail_read_attachment` | `mail:read` | `{ messageId, attachmentId }` | Extract text/tables from attachments (PDF, DOCX, XLSX, PPTX, CSV, TXT, JSON, MD), auto-fetching from S3/IMAP if needed. |
| `mail_get_attachment_download_url` | `mail:attachment_download` | `{ messageId, attachmentId }` | Issue a 5-minute signed URL to download the original binary attachment locally (for browser upload, ERP import, or local processing). |
| `mail_sql_query` | `mail:sql_read` | `{ sql }` | Run a single read-only `SELECT` / `WITH` SQLite query (up to 100 rows). Only available when token has access to all accounts. |
| `mail_spam_audit` | `mail:read` | `{ limit? }` | Scan Spam/Junk and cross-reference known contacts/domains to catch false-positive important emails. |
| `mail_contacts_search` | `mail:read` | `{ q?, limit? }` | Search auto-collected external contacts (name, email, company domain, message count). |
| `mail_folders_list` | `mail:read` | `{}` | List hierarchical user virtual folders and auto-classification rules. |

## Write, Draft & Send Tools

| Tool | Required Scope | Key Arguments | Purpose |
| --- | --- | --- | --- |
| `mail_draft_upsert` | `mail:draft` | `{ to, subject, bodyText, bodyHtml?, accountId?, threadId?, replyToMessageId?, cc?, draftKey? }` | Save or update an agent-attributed draft (returns `fromEmail`). Safe default; never sends externally. Syncs live into the user's open MailCraft editor. For **new** drafts (no `threadId`) when >1 mailbox is authorized, `accountId` is required (otherwise returns `400 ACCOUNT_SELECTION_REQUIRED` + `availableAccounts`). |
| `mail_send` | `mail:send` | `{ to, subject, bodyText, bodyHtml?, accountId?, threadId?, replyToMessageId?, cc?, bcc? }` | Queue an outbound email or reply (returns `fromEmail` + status). Protected by the token's policy (default: 5-min undo window; or human approval queue). Replies inherit the thread's mailbox; for **new** emails when >1 mailbox is authorized, confirm with the user and pass `accountId` (otherwise returns `400 ACCOUNT_SELECTION_REQUIRED` + `availableAccounts`). |
| `mail_organize` | `mail:organize` | `{ threadId, action, virtualFolderId? }` | `action`: `mark_read`, `mark_unread`, `star`, `unstar`, `archive`, `restore_inbox`, `add_virtual_folder`, `remove_virtual_folder`. Permanent deletion is forbidden. |

## MCP Resources

- `mailcraft://accounts` — Overview of authorized mailboxes and sync health.
- `mailcraft://profile/rules` — User's personal writing preferences (`AGENTS.md`) and distilled email memories (read before drafting replies to match tone and signature conventions).
