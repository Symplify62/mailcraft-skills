# MailCraft Read-Only SQL Schema & Query Guide (`mail_sql_query`)

## Rules & Limits
- Single statement only, strictly starting with `SELECT` or `WITH` (recursive CTEs `WITH RECURSIVE` are blocked).
- Maximum **100 rows** returned (`truncated: true` if more exist); text values > 600 chars are truncated.
- Always add `LIMIT` and sort explicitly.
- Credential/settings tables (`llm_providers`, `app_settings`, `agent_webhooks`, `agent_webhook_deliveries`) and secret columns (`secret_enc`, `api_key_enc`, `secret`, `password_hash`, `encrypted_dek`, `token_hash`) are blocked.
- Disabled automatically on tokens restricted to a subset of mailboxes (use `mail_search` instead).

## Key Tables

- **`accounts`**: `id`, `name`, `email`, `provider_kind`, `status`, `last_synced_at`
- **`threads`**: `id`, `account_id`, `subject`, `normalized_subject`, `snippet`, `participants_json`, `message_count`, `unread_count`, `has_attachments`, `is_starred`, `is_archived`, `is_trashed`, `is_spam`, `is_sent`, `last_message_at`
- **`messages`**: `id`, `account_id`, `thread_id`, `folder_id`, `direction` (`'inbound'`|`'outbound'`), `from_name`, `from_email`, `to_text`, `cc_text`, `subject`, `snippet`, `body_text`, `attachment_names`, `is_read`, `is_starred`, `has_attachments`, `sent_at`, `received_at`
- **`attachments`**: `id`, `message_id`, `filename`, `content_type`, `byte_size`, `is_inline`
- **`contacts`**: `id`, `email`, `display_name`, `company_domain`, `message_count`, `last_seen_at`
- **`virtual_folders`** & **`virtual_folder_memberships`**: `id`, `name`, `parent_id`, `thread_id`, `virtual_folder_id`
- **`calendar_items`**: `id`, `uid`, `kind` (`'event'`|`'todo'`), `title`, `description`, `location`, `start_at`, `end_at`, `due_at`, `all_day`, `status` (`'pending'`|`'completed'`|`'cancelled'`), `priority` (`'low'`|`'normal'`|`'high'`|`'urgent'`), `source`, `thread_id`, `message_id`, `remind_before_minutes`, `remind_at`, `reminder_sent_at`, `completed_at`, `created_at`

## Ready-to-Use Queries

### 1. Recent 24h Unread Inbox Threads
```sql
SELECT t.id, a.email AS mailbox, t.subject, t.snippet, t.has_attachments, t.last_message_at
FROM threads t
JOIN accounts a ON a.id = t.account_id
WHERE t.is_trashed = 0 AND t.is_spam = 0 AND t.is_archived = 0
  AND t.unread_count > 0
  AND t.last_message_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')
ORDER BY t.last_message_at DESC
LIMIT 30
```

### 2. Inbox Threads Waiting on Our Reply (Last 7 Days)
```sql
WITH latest AS (
  SELECT thread_id, MAX(sent_at) AS max_sent_at
  FROM messages
  GROUP BY thread_id
)
SELECT t.id, m.from_name, m.from_email, t.subject, m.sent_at
FROM threads t
JOIN latest l ON l.thread_id = t.id
JOIN messages m ON m.thread_id = l.thread_id AND m.sent_at = l.max_sent_at
WHERE t.is_trashed = 0 AND t.is_spam = 0 AND t.is_archived = 0
  AND m.direction = 'inbound'
  AND m.sent_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')
ORDER BY m.sent_at DESC
LIMIT 30
```

### 3. Recent Emails With PDF / Excel Attachments
```sql
SELECT m.thread_id, m.id AS message_id, att.id AS attachment_id,
       att.filename, att.byte_size, m.from_email, m.subject, m.sent_at
FROM attachments att
JOIN messages m ON m.id = att.message_id
WHERE att.is_inline = 0
  AND (lower(att.filename) LIKE '%.pdf' OR lower(att.filename) LIKE '%.xlsx' OR lower(att.filename) LIKE '%.xls')
ORDER BY m.sent_at DESC
LIMIT 25
```

### 4. Top Contacts Over Last 30 Days
```sql
SELECT from_email, MAX(from_name) AS sender_name, COUNT(*) AS msg_count, MAX(sent_at) AS last_at
FROM messages
WHERE direction = 'inbound' AND sent_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-30 days')
GROUP BY lower(from_email)
ORDER BY msg_count DESC
LIMIT 15
```

### 5. Upcoming Events & Overdue Pending To-Dos (Next 7 Days)
```sql
SELECT id, kind, title, priority, start_at, due_at, location, thread_id
FROM calendar_items
WHERE status = 'pending'
  AND COALESCE(start_at, due_at) <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+7 days')
ORDER BY COALESCE(start_at, due_at) ASC
LIMIT 30
```
