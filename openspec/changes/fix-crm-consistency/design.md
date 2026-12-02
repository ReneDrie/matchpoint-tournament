# Design: fix-crm-consistency

## Context

Seat logic is currently split:

- `occupiedRegistrationSpots()` and `reservedSponsorSpots()` serve the public path.
- Inline `COUNT(confirmed)` serves the admin paths.
- `assertSponsorPlayerCapacity()` runs on every PATCH of a sponsored player.

## Goals / Non-Goals

**Goals:**

- One seat rule.
- No stuck records.

**Non-Goals:**

- Changing sponsor pricing.

## Decisions

- **Shared seat helper.** Introduce `availableSeats(PDO $db, int $tournamentId, ?int $excludePlayerId = null): int`. It is called inside the same locked transaction introduced by `harden-registration-checkout`. Land that change first, or add the lock here when this one lands first.
- **Sponsor check on link changes only.** Compare the old and new `sponsor_id` in PATCH and call `assertSponsorPlayerCapacity` only when they differ and the new value is not null.
- **Broadcast recipients.** The client sends the explicit `player_ids` it previewed. The server intersects them with the eligible statuses and returns `{recipient_count}`. A dry-run flag (`preview=true`) returns the count without sending, so the confirm dialog shows the server's number.
- **No-membership flag.** Add a `players.no_association_membership BOOLEAN`. The shared qualification validator accepts it.

## Risks / Trade-offs

- [Players registered with the declaration before this change have no stored flag] → The migration sets the flag where the KNLTB number and both ratings are NULL.

## Decisions taken during implementation

- **Shared helpers in `backend/src/functions.php`** (introduced by `scheduled-maintenance`):
  - `availableSeats()` (capacity minus `occupiedRegistrationSpots` and `reservedSponsorSpots`, optionally excluding one player's own live seat);
  - `playingQualificationError()`;
  - `noMembershipDeclared()`. When an edit leaves the field out, it falls back to the stored flag.

  Manual add and reactivation lock the edition row (`FOR UPDATE`) before counting.

- **Sponsor players.** Adding or reactivating a sponsor player checks the sponsor's allowance, not public seats: that seat is already reserved for the sponsor. Without a sponsor, the public seat rule applies. The allowance is checked only when the sponsor link changes or the player becomes confirmed again.
- **API field name.** The declaration keeps the existing public field name `no_tennis_association_membership` in every request and response. The column is `players.no_association_membership`.
- **One migration (`014_crm_consistency.sql`)** instead of three:
  - the declaration column and its backfill;
  - nullable acceptance times plus `added_by_user_id`/`added_by_staff_at`;
  - `sponsors.invoice_amount_cents`.

  The backfill sets the declaration where a player has no KNLTB number and not both strengths (the only way such a registration could pass). Players already added by staff (found through their `player.created_manually` audit entry) get `added_by_*` and lose the acceptance time they never gave. A test seeds a pre-014 database and checks both.

- **Information email (`staff_added_notice`).** It names the edition, the privacy statement and terms with their versions (linked when `PRIVACY_URL`/`TERMS_URL` are set; the final documents are still a production input) and a 30-minute manage link.
- **Check-in.** Only `confirmed` players can check in; checking out is always allowed, so a mistake can be undone. Re-checking in keeps the first check-in time. The UI hides the button for other statuses unless the player is already checked in.
- **Broadcasts.** The client always sends the ids it previewed. With ids, the server keeps only `confirmed`/`payment_pending` players of the edition. `preview: true` returns `{recipients, preview}` without sending, and the confirm dialog shows that number and how many selected players are skipped. The `checked_in` filter now also requires `confirmed`.
- **Sponsors.**
  - Website: empty, or a valid `http(s)` URL of at most 500 characters.
  - Delete: refused while any player (any status) is linked. The sponsor's slides are removed in the same transaction and the logo file after commit.
  - Invoice amount: the API returns `invoice_amount_cents` (NULL = package) and `invoice_cents` (effective). The UI takes euros.
  - Lowering a package checks the sponsors on that package without an override. Changing a sponsor checks the new effective limit (override, or the new package's).
- **Overview endpoint** `GET /api/admin/overview` (Administrators and Hosts) returns:
  - match counts: total and completed without byes, round count and current round;
  - the next 5 scheduled matches;
  - the 5 latest active registrations, names only.

  The overview page polls it through `usePolledResource`.

- **Self-service song.** The Spotify suggestion field moved to `shared/SpotifySongField.tsx` and is used by registration and self-service. The server clears the stored link when the text changes without a valid new track.
