# Proposal: privacy-retention

## Why

The plan commits to anonymising operational personal data 90 days after the event. Today only a `players.anonymized_at` column and `tournaments.retention_days` exist, and nothing ever writes to them.

Personal data also lives in places with no link to a player record:

- `waitlist_entries`
- `email_messages.recipient_email`
- `staff_invitations`
- audit payloads, for example `staff.invited` emails and IP addresses
- expired tokens and sessions

Payments use `ON DELETE RESTRICT`, so anonymisation has to update rows rather than delete them. This is a GDPR commitment made in the privacy statement, so it must be in place before production.

## What Changes

- A daily CLI job, `bin/retention.php`, run from cron. Once `retention_days` have passed after an edition's start, it:
  - anonymises players (name kept only as a public player number reference, as the plan specifies)
  - anonymises waitlist entries, email log recipients and audit IPs/emails
  - deletes expired tokens, sessions, rate-limit rows and password resets
- IP addresses in the audit log are removed after 90 days, also for the running edition.
- Every run writes an audit record with counts only.
- A dry-run mode, and an Administrator-visible "retention status" line per edition.
- Out of scope: data-subject access/export requests, which are handled manually for now.

## Capabilities

### New Capabilities

- `data-retention`: automatic anonymisation and cleanup of personal data after the retention period.

### Modified Capabilities

None.

## Impact

- `backend/bin/retention.php`
- cron documentation
- the settings UI line
- migration (next free number), if additional `anonymized_at` columns are needed
- tests
- the status doc, section 5
