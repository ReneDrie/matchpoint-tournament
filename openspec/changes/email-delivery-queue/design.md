# Design: email-delivery-queue

## Context

TransIP shared hosting has no long-running processes. Cron runs at most every minute (to be confirmed on the package). Volumes are small: at most a few hundred mails per day.

## Goals / Non-Goals

**Goals:**

- Durable delivery.
- No provider calls inside requests or transactions.

**Non-Goals:**

- An external queue service.

## Decisions

- **Table `email_jobs`.** Columns: id, type, recipient, campaign_id, payload_json (ids only), status, attempts, next_attempt_at, provider_message_id. Constraint: UNIQUE(campaign_id, recipient).
- **Worker.** Cron runs `* * * * * php bin/send-mail.php`. The worker takes a claim lock with `SELECT … FOR UPDATE SKIP LOCKED LIMIT 20` (MySQL 8), sends, updates the job and stops after 50 s.
- **Links needing tokens (manage link, invitation, reset).** The worker issues the token itself when it builds the mail. The request only records the intent. This keeps tokens out of the database while keeping the existing "new link invalidates old" semantics.
- **Fallback when cron runs rarely.** After commit, the request triggers at most one opportunistic send attempt inside `register_shutdown_function` after `fastcgi_finish_request()`, only where that is available.

## Risks / Trade-offs

- [A cron interval of 1–5 minutes delays the confirmation email] → The opportunistic send attempt covers the common case.
- [Moving token issuing into the worker changes when links expire] → The 30-minute window starts at send time, which is better for the user.
