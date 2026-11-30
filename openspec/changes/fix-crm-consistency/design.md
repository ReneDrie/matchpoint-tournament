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
