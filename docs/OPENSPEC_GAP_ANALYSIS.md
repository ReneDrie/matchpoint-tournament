# OpenSpec conversion and gap analysis

**Date:** 27 November 2026
**Based on:** `docs/IMPLEMENTATION_PLAN.md`, `docs/IMPLEMENTATION_STATUS.md` (18 Aug 2026), `docs/OPTIMIZATION_BACKLOG.md` and a code audit of `main` (commit `7206a64`).

## What changed

The plan is now in OpenSpec format under `openspec/`:

- **`openspec/specs/`** holds 18 baseline capability specs. They describe only the behaviour the code delivers today, after checking it against the code. Broken behaviour is left out on purpose.
- **`openspec/changes/`** holds 15 change proposals. Together they cover:
  - what is left of the plan;
  - the backlog's P0 items;
  - the defects the audit found.

  Each change has a proposal, delta specs, a design and tasks.

- **`openspec/config.yaml`** holds project constraints: TransIP hosting, scale, privacy, roles and language.

From now on, the specs say how the system should behave. `IMPLEMENTATION_STATUS.md` remains the progress log.

Useful commands:

```bash
openspec list            # changes and task progress
openspec list --specs    # capabilities
openspec show <change>   # read one change
openspec validate --all --strict
```

## Status items marked ✅ that are not true

| Status claim                                                                       | Reality                                                                                                                                                                                      | Fixed by                                 |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Secure single-use player links / self-service (sect. 1)                            | `POST /api/players/access-link` returns **500** for known emails. Its message type is missing from the DB ENUM. Unknown emails get 202, so the endpoint reveals which emails are registered. | `harden-secure-links`                    |
| Configurable registration deadline (sect. 1)                                       | Only the UI and the waitlist check it. `POST /api/registrations` does not.                                                                                                                   | `harden-registration-checkout`           |
| Duplicate-payment protection (plan)                                                | One email can create several payable checkouts. The capacity check is not atomic.                                                                                                            | `harden-registration-checkout`           |
| Auto-refresh, offline fallback and "laatst bijgewerkt" on `/presentatie` (sect. 4) | The slideshow **stops after one slide** when all slides have the same duration. The offline indicator and the update time are never rendered.                                                | `fix-event-day-displays`                 |
| Upload of images up to 10 MB (sect. 4)                                             | PHP's default 2 MB limit applies, and the user gets a generic error.                                                                                                                         | `fix-event-day-displays`                 |
| TransIP direction documented (sect. 5)                                             | The build produces a Cloudflare Worker with no HTML. Nothing can be uploaded to Apache as is.                                                                                                | `transip-static-deployment`              |
| Local mail queue (sect. 1)                                                         | "Queued" mail is never sent. No worker exists.                                                                                                                                               | `email-delivery-queue`                   |
| Multiple editions, one active (plan)                                               | There is no way to create an edition. Admin routes fall back to `tournament_id = 1`. Privacy and terms versions stay `draft-1`.                                                              | `tournament-editions`                    |
| "Wedstrijden en Planning: placeholder" (sect. 3, 🟡)                               | Stale: both screens are complete.                                                                                                                                                            | `production-operations` (status cleanup) |
| README: seeded admin `info@…`                                                      | No seed exists. Admins are created with `bin/create-admin.php`.                                                                                                                              | `production-operations`                  |
| README: apply migrations in order to upgrade                                       | Migrations start at `002` and do not reproduce `schema.sql`. Foreign keys, unique player numbers and indexes are missing.                                                                    | `transip-static-deployment`              |

## Security issues found (confirmed in code)

- **SVG sponsor logos** are checked with a regex denylist. It can be bypassed with namespaced `<svg:script>` or entity-encoded `javascript&#58;`. The files are served from the API origin that holds the session cookie, so this is stored XSS that can take over admin access. Fixed by `harden-staff-security`.
- **Live tokens are stored in plaintext** in `email_messages.metadata_json`. This includes staff invitation links that can create an Administrator. Fixed by `harden-secure-links`.
- **The login rate limit can be bypassed** by adding whitespace to the email. Unknown accounts also answer measurably faster. Fixed by `harden-staff-security`.
- **The CSV export allows formula injection.** Fixed by `harden-staff-security`.
- **There are no security headers, and `display_errors` is on** in the Docker image. If `backend/` becomes the web root, `schema.sql`, `vendor/` and `bin/` are exposed. Fixed by `transip-static-deployment`.

## Event-day data-loss risks

- **"Opnieuw publiceren"** on a published draw, any draw edit, or a capacity change **deletes every match and result**.
- **A Host with a stale view** who taps the other player triggers a silent correction that wipes later rounds.

Both are fixed by `protect-live-bracket`. That change also takes over the status doc's current "next step", the bracket progression integration tests, and writes them against the safe behaviour.

## Second pass (27 November 2026)

A review of the first version of this plan found work no change owned, flaws in the plan and dropped audit findings. All are now folded in:

- **New change `scheduled-maintenance`:** one cron job that re-checks open payments, expires reservations and waitlist invitations, and removes orphaned uploads. Two other changes referred to this job before it existed.
- **New change `host-view-resilience`:** connection indicator and read-only offline mode for the Host matches view. Winner taps are not queued offline.
- **`protect-live-bracket`** gained: clear a result, walkover, what happens when a placed player is cancelled, results only while the tournament is live, deadline not after start.
- **`harden-staff-security`** gained: atomic rate limiting and proxy handling, session write throttling (backlog P0 #3), password-changed email, a reduced participant payload for Hosts.
- **`harden-registration-checkout`** gained: input length limits, Spotify 503, parallel waitlist joins, no Mollie call for unknown webhook ids.
- **`fix-crm-consistency`** gained: consent for staff-added players, sponsor website validation, sponsor delete, invoice amount per sponsor, edition on check-in audit entries, a staff overview with real data instead of placeholders.
- **`fix-event-day-displays`** gained: partial slide updates and sponsor slide validation.
- **`tournament-editions`** gained: past editions stay public at `/toernooi?editie=`.
- **`email-delivery-queue`** gained: the daily summary email, whose settings already exist.
- **`privacy-retention`** gained: audit IP addresses removed after 90 days.
- **`production-operations`** gained: a frontend unit test runner, request logging, extra staging checks.
- **`harden-secure-links`** gained: a role choice on the invite form, which today always invites a Host.
- **Plan flaws fixed:** migration numbers are no longer hardcoded; dangling references point at real changes.
- **Baseline specs re-verified** scenario by scenario against the code. 14 statements were corrected, and `staff-overview` and `service-health` were added.

Defaults chosen that are yours to overrule:

- Hosts keep seeing participants' phone numbers, but no longer email, date of birth or KNLTB number.
- Offline winner entry is blocked rather than queued.
- The next person on the waitlist is not invited automatically.
- A player cancelled after the draw is published stays in the bracket and gets a walkover.

## Recommended order

1. `harden-secure-links`: small, and fixes a broken user-facing flow.
2. `transip-static-deployment`: unblocks staging. Start with the 1.1 vinext export spike.
3. `protect-live-bracket`: includes the planned bracket tests.
4. `harden-registration-checkout`: backlog P0 #1.
5. `harden-staff-security`.
6. `fix-event-day-displays`: backlog P0 #2 and #4.
7. `production-operations`: CI and the unit test runner first, so everything after it is tested on push.
8. `host-view-resilience` (needs 3 and 6), `scheduled-maintenance` (needs 4).
9. `fix-crm-consistency`, `improve-schedule-planning`, `email-delivery-queue`.
10. `privacy-retention`, `mollie-refunds`, `tournament-editions`. These need the legal and production inputs below.

## Production inputs still needed (unchanged from the plan, plus new ones)

1. The legal entity, the Mollie live account, and the VAT and refund wording. Blocks `mollie-refunds` copy.
2. The final privacy statement and terms, with URLs. Blocks `tournament-editions` consent links.
3. The Brevo API key and a verified sender.
4. TransIP database credentials and a staging path. **New:** confirm the PHP handler (mod_php or FPM), the cron frequency and whether `.user.ini` is allowed.
5. **New:** an off-host backup target.
6. **New:** whether payer names must be kept 7 years for bookkeeping. Affects `privacy-retention`.

## Deliberately not changed

These backlog items stay in `OPTIMIZATION_BACKLOG.md` until staging measurements justify them:

- incremental draw PATCH (P1);
- per-screen data loading and bundle splitting (P1);
- image variants (P1);
- index tuning and delta feeds (P2);
- splitting the API monolith.
