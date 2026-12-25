# MailCraft MCP Tools & Resources Reference

MailCraft exposes **29 scoped MCP tools** and **2 MCP resources** via `POST /api/mcp` (bridged automatically by `scripts/mcp-bridge.mjs` or callable via `scripts/mailcraft-cli.mjs`), plus `POST /api/v1/attachments` for multipart binary attachment uploads up to 30 MiB.

## Read & Discovery Tools (`mail:read`, `mail:search_remote`, `mail:sql_read`, `mail:attachment_download`)

| Tool | Required Scope | Key Arguments | Purpose |
| --- | --- | --- | --- |
| `mail_list_accounts` | `mail:read` | `{}` | List authorized mailboxes, provider types, folders, and last sync times. |
| `mail_search` | `mail:read` | `{ q?, view?, accountId?, virtualFolderId?, unreadOnly?, limit?, offset? }` | Local FTS5 full-text search across subject, participants, body, and attachment names. |
| `mail_search_remote` | `mail:search_remote` | `{ q, accountId?, limit? }` | Search upstream IMAP/Gmail servers for older history not yet synced locally and pull matches in. |
| `mail_read_thread` | `mail:read` | `{ threadId, maxBodyCharsPerMessage? }` | Read full messages, participants, and attachment IDs in a thread. Auto-hydrates stub bodies when needed. |
| `mail_fetch_remote_body` | `mail:read` | `{ messageId }` | Fetch the full body of a specific older message (`bodyState` is `stub` or `evicted`) from upstream IMAP/Gmail. |
| `mail_read_attachment` | `mail:read` | `{ messageId, attachmentId }` | Extract text/tables from attachments (PDF, DOCX, XLSX, PPTX, CSV, TXT, JSON, MD), auto-fetching from S3/IMAP if needed. |
| `mail_get_attachment_download_url` | `mail:attachment_download` | `{ messageId, attachmentId }` | Issue a 5-minute signed URL to download the original binary attachment locally. |
| `mail_sql_query` | `mail:sql_read` | `{ sql }` | Run a single read-only `SELECT` / `WITH` SQLite query (up to 100 rows). Only available on full-account tokens. |
| `mail_spam_audit` | `mail:read` | `{ limit? }` | Scan Spam/Junk and cross-reference known contacts/domains to catch false-positive important emails. |
| `mail_contacts_search` | `mail:read` | `{ q?, limit? }` | Search auto-collected external contacts (name, email, company domain, message count). |
| `mail_folders_list` | `mail:read` | `{}` | List hierarchical personal virtual folders and auto-classification rules. |
| `mail_drafts_list` | `mail:read` | `{ accountId?, limit? }` | List drafts in the Drafts box (scoped to authorized accounts) with attachment metadata. |
| `mail_outbox_list` | `mail:read` | `{ status?, accountId?, limit? }` | List Outbox queue jobs (`scheduled`, `pending_approval`, `sent`, `failed`, `cancelled`, `rejected`). |
| `mail_signatures_list` | `mail:read` | `{ accountId? }` | List signatures, per-account scene defaults (`compose`/`reply`/`forward`), and business card profile fields. |
| `mail_memories_list` | `mail:read` | `{ q?, proposalStatus? }` | Read `AGENTS.md` writing rule, personal memories, and pending Auto-Dream proposals. |
| `mail_automations_list` | `mail:read` | `{ runsFilter?, runsLimit? }` | List scheduled AI automations, recent run reports, and templates. Only available on full-account tokens. |

## Draft, Send, Outbox & Organize Tools (`mail:draft`, `mail:send`, `mail:organize`)

| Tool | Required Scope | Key Arguments | Purpose |
| --- | --- | --- | --- |
| `mail_draft_upsert` | `mail:draft` | `{ to, subject, bodyText, bodyHtml?, accountId?, threadId?, replyToMessageId?, cc?, bcc?, draftKey?, signatureId?, attachments?, sourceAttachments?, inlineBase64Attachments? }` | Save or update an agent-attributed draft (returns `fromEmail`). Supports attachments & signatures (`'default'`, `'none'`, or ID). Requires explicit `accountId` for new drafts when >1 mailbox is authorized. |
| `mail_draft_delete` | `mail:draft` | `{ draftKey }` | Delete a draft by `draftKey`. |
| `mail_send` | `mail:send` | `{ to, subject, bodyText, bodyHtml?, accountId?, threadId?, replyToMessageId?, cc?, bcc?, signatureId?, attachments?, sourceAttachments?, inlineBase64Attachments? }` | Queue an outbound email or reply (returns `fromEmail` + status). Protected by undo window or approval policy. Requires explicit `accountId` for new sends when >1 mailbox is authorized. |
| `mail_outbox_cancel` | `mail:send` | `{ outboxJobId }` | Cancel a `scheduled` or `pending_approval` outbox job back to Drafts. Agents cannot approve or skip undo windows. |
| `mail_organize` | `mail:organize` | `{ threadId, action, virtualFolderId? }` | Organize a single thread: `mark_read`, `mark_unread`, `star`, `unstar`, `archive`, `trash`, `mark_spam`, `restore_inbox`, `add_virtual_folder`, `remove_virtual_folder`. Permanent deletion is forbidden. |
| `mail_organize_bulk` | `mail:organize` | `{ threadIds, action, virtualFolderId? }` | Batch organize 1–50 threads in one call. Same safe actions; permanent deletion is forbidden. |

## Workspace & Sync Management Tools (`mail:workspace`)

| Tool | Required Scope | Key Arguments | Purpose |
| --- | --- | --- | --- |
| `mail_account_sync` | `mail:workspace` | `{ accountId }` | Manually trigger immediate IMAP/Gmail/POP3 sync for an authorized mailbox (15s per-account cooldown). |
| `mail_folders_manage` | `mail:workspace` | `{ operation: 'create'\|'update'\|'delete'\|'run_rules', folderId?, name?, parentId?, color?, rules?, applyNow? }` | Create/update/delete personal virtual folders and auto-classification rules, or run rules immediately. Full-account tokens only. |
| `mail_signatures_manage` | `mail:workspace` | `{ operation: 'create'\|'update'\|'delete'\|'set_defaults'\|'update_profile', ... }` | Create/edit/delete signatures (including preset business card rendering), configure scene defaults, or update card profile. |
| `mail_memories_manage` | `mail:workspace` | `{ operation: 'update_rule'\|'create_memory'\|'update_memory'\|'delete_memory'\|'resolve_proposal', ... }` | Update `AGENTS.md`, CRUD personal memories, or approve/dismiss pending Auto-Dream proposals. Full-account tokens only. |
| `mail_automations_manage` | `mail:workspace` | `{ operation: 'create'\|'update'\|'delete'\|'run_now'\|'mark_run_state', ... }` | Create/edit/toggle/delete AI scheduled automations, trigger an immediate run, or mark run reports read/archived. Full-account tokens only. |

## Calendar & To-Do Tools (`mail:read`, `mail:workspace` — Full-Account Tokens Only)

| Tool | Required Scope | Key Arguments | Purpose |
| --- | --- | --- | --- |
| `calendar_list` | `mail:read` | `{ kind?, status?, from?, to?, threadId?, limit? }` | Query personal calendar events (`event`) and to-dos (`todo`) by date window, status, or linked email `threadId`. Full-account tokens only. |
| `calendar_manage` | `mail:workspace` | `{ operation: 'create'\|'update'\|'delete', id?, kind?, title?, description?, location?, startAt?, endAt?, dueAt?, allDay?, status?, priority?, threadId?, remindBeforeMinutes? }` | Create, update, complete, reschedule, or delete calendar events and to-dos with optional email `threadId` linkage and reminders (`null` disables reminders or clears timestamps). Full-account tokens only. |

## Binary Attachment Upload (REST)

- **`POST /api/v1/attachments`** (`mail:draft` or `mail:send`): Upload `multipart/form-data` (`file`, max 30 MiB) to get `{ blobSha256, name, contentType, size }`, then pass it inside `attachments` on `mail_draft_upsert` or `mail_send`. CLI `draft` / `send --attach ./path` handles this automatically.

## MCP Resources

- `mailcraft://accounts` — Overview of authorized mailboxes and sync health.
- `mailcraft://profile/rules` — User's personal writing preferences (`AGENTS.md`) and distilled email memories.
