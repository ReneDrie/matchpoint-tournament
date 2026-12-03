# Tasks

## 1. Queue

- [x] 1.1 Migration (next free number) (`email_jobs`, `email_campaigns`); mirror in `schema.sql`; verify migration test
- [x] 1.2 Replace direct Brevo calls with enqueue-after-commit in all callers; verify no `sendTransactionalEmail` call remains inside a transaction (grep test)
- [x] 1.3 `bin/send-mail.php` worker with claiming, retries, timeouts; verify integration test with a fake Brevo returning 503 then 200

## 2. Broadcasts

- [x] 2.1 Campaign creation with unique jobs and audit before sending; progress in the Communications UI; verify interrupted-worker test
- [x] 2.2 Document the cron entry in `docs/DEPLOYMENT_TRANSIP.md` and update `IMPLEMENTATION_STATUS.md`

## 3. Daily summary

- [x] 3.1 Enqueue the daily summary once per day from the worker, using the existing `daily_summary_email` and `daily_summary_time` settings; verify a test that two runs after the time send one email with counts only
