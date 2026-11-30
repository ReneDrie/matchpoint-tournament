# Proposal: email-delivery-queue

## Why

Email has three gaps.

- **Queued mail is never sent.** "Queued" mail without a Brevo key is only a log entry, and no worker ever sends it. Failed mail is never retried.
- **Broadcasts can stall and leave no trace.** A broadcast makes up to 300 sequential Brevo calls inside one HTTP request. That can exceed PHP time limits and leave a partial send with no audit entry, because the audit is written after the loop.
- **Brevo calls hold database locks.** Brevo calls run inside open transactions and row locks (reconciliation, waitlist invite).

These come from OPTIMIZATION_BACKLOG P1, "E-mail via duurzame wachtrij".

## What Changes

- **Every email becomes a durable job.** Requests only enqueue the job, after their transaction commits. A cron-driven CLI worker (`bin/send-mail.php`) sends in small batches with bounded retries, exponential backoff and connect/total timeouts.
- **Broadcasts become campaigns.** A broadcast is a campaign with one unique job per recipient, and the UI shows sent and failed progress.
- **Secrets stay out of the database.** Job payloads carry only ids. The worker builds tokens and URLs at send time when a link is needed, or the token is created by the enqueuing request and passed only to the worker in memory. The design picks the first option.
- **Daily summary.** The settings already exist but nothing sends it. The worker sends one summary per day with counts only.
- **Out of scope:** changing email templates or wording.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `transactional-email`: delivery moves to an asynchronous queue with retries. The "local queue" requirement is replaced. Adds the daily summary.
- `player-broadcasts`: a broadcast becomes a resumable campaign with progress.

## Impact

- `sendTransactionalEmail()` and every caller.
- A new migration (next free number) for `email_jobs`/`email_campaigns`.
- `backend/bin/send-mail.php` and a cron entry.
- `Communications` UI.
- Tests.

Depends on `harden-secure-links`, which provides the no-secrets rule.
