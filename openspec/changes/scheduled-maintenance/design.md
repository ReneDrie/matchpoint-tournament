# Design: scheduled-maintenance

## Context

TransIP offers cron with PHP CLI and no long-running processes. `reconcileMolliePayment()` already holds the confirmation logic; after `harden-registration-checkout` it runs under a row lock.

## Goals / Non-Goals

**Goals:**

- One script, one cron line, each step independent.

**Non-Goals:**

- A general job framework.

## Decisions

- **Single entry point with steps.** `bin/maintenance.php [--only=payments|reservations|waitlist|uploads] [--dry-run]`. One cron line every 5 minutes. A separate script per job was rejected: four cron lines to keep in sync on shared hosting.
- **No overlap.** `SELECT GET_LOCK('mpt-maintenance', 0)`; exit when not acquired.
- **Bounded provider calls.** At most 50 payments per run, oldest first, with the same connect and total timeouts as the web path.
- **Orphan detection.** List files, subtract the paths referenced by `sponsors.logo_path` and slide image paths, and delete only those older than 24 hours so an upload in progress is never removed.
- **Shared code.** Move reconcile and expiry into functions under `backend/src/` that both `index.php` and the script include.

## Risks / Trade-offs

- [Cron on the TransIP package may run less often than every 5 minutes] → Every step is correct at any interval; only the delay grows. Confirm the interval on staging.
- [Deleting a file that is still needed] → 24-hour age guard, dry-run mode and backups from `production-operations`.
