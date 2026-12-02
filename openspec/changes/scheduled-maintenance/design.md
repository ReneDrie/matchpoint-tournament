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

## Decisions taken during implementation

- **Shared code as functions, not classes.** `occupiedRegistrationSpots`, `reservedSponsorSpots`, `sendTransactionalEmail` and `reconcileMolliePayment` moved unchanged from `public/index.php` to `backend/src/functions.php`, which `bootstrap.php` loads. Call sites in the API stay the same. The source-reading tests (`rendered-html`, `message-types`) now read both files.
- **Steps live in `Matchpoint\Maintenance`.** `bin/maintenance.php` only parses options, takes the lock, runs the steps, prints one line and writes the audit entry. Each step returns counts only, never names or addresses.
  - Exit codes: 0 done, 1 a step failed (the other steps still run), 2 bad option, 3 another run is busy.
  - The audit entry `maintenance.run` holds the per-step counts and is written only when something changed and it is not a dry run.
- **Lock name includes the database** (`mpt-maintenance:<database>`), because a MySQL server on shared hosting may serve other sites.
- **Payments.**
  - Candidates are payments with a Mollie id, status `open`, `pending` or `authorized`, and created more than 10 minutes ago.
  - At most 50 per run, ordered by the last check (then creation), so a payment that stays open cannot starve newer ones.
  - A Mollie error on one payment is counted and logged without the payment's details, and the run continues.
  - Dry run counts candidates without calling Mollie.
- **Pending refunds** are not re-checked yet: there are no refund records until `mollie-refunds` adds them. That change adds its step here.
- **Reservations.** Abandoned checkouts expire through the payments step once Mollie reports `expired`/`canceled`/`failed`, as the spec requires. The reservations step only closes registrations whose reservation lapsed without a Mollie payment ever being created (the request died after phase 1): no checkout was shown, so no payment can follow. Their `creating` payment row becomes `failed`.
- **Waitlist.** `GET /api/admin/waitlist` no longer writes: it shows a lapsed invitation as `expired` with `IF(...)`, and the job stores the state and removes the link hash. Seat counting already ignored lapsed invitations.
- **Uploads.**
  - Only `uploads/sponsors` and `uploads/presentation` are scanned; hidden files such as `.htaccess` are never touched.
  - References come from `sponsors.logo_path` and `presentation_slides.image_path`. Age is the file's modification time.
  - The folder is `UPLOADS_DIR` (TransIP: inside `public_html`) or `public/uploads` next to `bin/` (Docker); `--uploads=` overrides both.
- **Test stability.** Integration requests are retried once when Node reuses a kept-alive connection that Apache just closed ("other side closed"). That happened after tests that spend seconds in `docker exec`. The request never reached the API, so the retry is safe.
