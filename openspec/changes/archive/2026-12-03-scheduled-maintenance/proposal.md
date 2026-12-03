# Proposal: scheduled-maintenance

## Why

Several changes rely on background work that nobody owns. `harden-registration-checkout` and `mollie-refunds` both refer to a periodic job, and the optimisation backlog asks for one (sections 4, 5, 7, 9 and 10). Today the only CLI script is `bin/create-admin.php`, so:

- a payment whose Mollie webhook is missed stays open until the registrant happens to open the status page;
- abandoned checkouts and their reservations are only tidied when something else touches them;
- waitlist invitations are only marked expired when an Administrator opens the waitlist screen;
- uploaded files whose database row was deleted or never saved stay on disk.

## What Changes

- One cron-driven CLI entry point, `bin/maintenance.php`, safe to run every 5 minutes, that:
  - re-checks open payments and pending refunds with Mollie;
  - expires lapsed reservations and abandoned checkouts;
  - marks lapsed waitlist invitations as expired;
  - removes orphaned upload files older than 24 hours.
- Each run records counts in the audit log only when it changed something, and prints a one-line summary for the cron log.
- The waitlist GET no longer writes; expiry is evaluated when reading and stored by the job.
- Out of scope:
  - sending email (see `email-delivery-queue`);
  - anonymisation and credential purge (see `privacy-retention`);
  - inviting the next waitlisted person automatically. That stays a manual Administrator decision.

## Capabilities

### New Capabilities

- `maintenance-jobs`: periodic reconciliation and cleanup that keeps payments, reservations, invitations and uploads consistent without a user request.

### Modified Capabilities

None.

## Impact

- New `backend/bin/maintenance.php`.
- The reconcile and waitlist code in `backend/public/index.php`, moved into functions the script can call.
- A cron entry in `docs/DEPLOYMENT_TRANSIP.md`.
- Integration tests that run the script.

Depends on `harden-registration-checkout` for the `expired` status. Backlog priority: P1.
