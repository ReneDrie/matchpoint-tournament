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

## Decisions taken during implementation

- **Jobs are written inside the request's transaction (transactional outbox).** Where a request already has a transaction (payment reconciliation, waitlist invite, password reset, broadcast), the job is inserted in it, so it becomes visible exactly when the change commits and disappears with a rollback. No request or transaction calls Brevo; `tests/message-types.test.php` checks that only `MailQueue` calls `MailTransport::send` and that `sendTransactionalEmail` is gone.
- **`email_messages` stays the message log.** Each job (`email_jobs.email_message_id`) points to its log row, which is created as `queued` and updated by the worker. A `dedupe_key` column (unique) makes the daily summary once per edition per day, and the status `cancelled` is added for jobs that no longer apply.
- **Claiming.** A run claims up to 20 due jobs with `FOR UPDATE SKIP LOCKED` and sets `claimed_until` (5 minutes); each job is marked `sending` just before the Brevo call. A claim that lapses (worker died before sending) is picked up again. A job left in `sending` for 5 minutes may already have been delivered, so it is marked `failed` and never resent: nobody gets an email twice. `bin/send-mail.php` also holds a named lock, like `bin/maintenance.php`, and has `--max=<n>` to rehearse an interrupted run.
- **Retries.** Network errors, timeouts, 429 and 5xx are retried after 1, 2, 4 and 8 minutes; the fifth failure, or any other 4xx, marks the job `failed`. Provider calls use curl with a 5 s connect and 15 s total timeout.
- **Tokens at send time.** The worker issues the manage token (`payment_confirmation`, `staff_added_notice`, `player_access_link`) and replaces the placeholder hash of a staff invitation (24 h from sending), a password reset (30 min from sending) and a waitlist invitation. The waitlist's 48 hours still start at the invite, because they hold a seat. A job is cancelled instead of sent when its link no longer applies (player no longer active, invitation accepted or replaced, reset used).
- **No local links in responses.** The invitation endpoints no longer return `accept_url`/`invite_url` in local or testing: the token does not exist until the email is sent. Integration tests read the link from the sent email, as they already did for players.
- **Test-only fake Brevo.** `BREVO_FAKE=true` (refused outside `APP_ENV=testing`, like `MOLLIE_FAKE`) answers with the status in `BREVO_FAKE_CONTROL_PATH`, so the 503-then-200 test runs without a network.
- **Broadcasts.** The campaign, its jobs and the audit entry (`email.broadcast_queued`, replacing `email.broadcast_sent`) are committed together before any email is sent. Two selected players with the same address get one email. The body is personalised at send time; a player who is no longer active by then is skipped (`cancelled`). The Communications screen shows queued, sent and failed per campaign and refreshes every 15 seconds while a campaign is still sending.
- **Daily summary.** Editions in `registration` or `live` with a summary address get one summary per local day once `daily_summary_time` has passed in the edition's time zone. Counts for that local day: new registrations, payments received, registrations now cancelled or refunded (by `updated_at`), waitlist joins, failed emails. No names, addresses or links.
