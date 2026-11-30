# Proposal: fix-crm-consistency

## Why

Staff paths apply different rules than the public flow, and some data ends up in dead ends.

- **Manual add ignores part of the capacity.** It counts only confirmed players. Live payment reservations, waitlist invitations and sponsor-reserved seats are ignored.
- **Reactivation skips the capacity check.** Setting a cancelled or refunded player back to `confirmed` does not check capacity at all.
- **Sponsored players can get stuck.** Saving one re-checks the sponsor's package limit. If the sponsor is inactive, or its allowance was lowered, the player cannot even be cancelled. Allowances can be lowered below the number of players already assigned.
- **Check-in ignores status.** Hosts can check in cancelled, refunded or unpaid players.
- **Broadcasts can reach the wrong people.** The broadcast UI previews the selected players filtered by the current view. The server sends to every selected id, whatever the filter or status, so cancelled or hidden players get mailed.
- **The no-membership option is a dead end.** Registration accepts "no tennis association membership", but the flag is not stored. Self-service and admin edits then demand a KNLTB number or ratings, so such a player can never be edited.
- **Self-service leaves a stale song link.** Changing the song keeps the old Spotify track URL.

## What Changes

- **One seat-availability rule** shared by public registration, manual add and reactivation.
- **Sponsor limits** only apply when a player is newly linked to a sponsor or the link is changed. They do not apply to unrelated edits or cancellation.
- **Lowering a package or override** below the number of assigned confirmed players returns 409.
- **Check-in** is only allowed for `confirmed` players.
- **Broadcasts** are sent to exactly the recipient list the Administrator previewed. Selected players must be confirmed or pending in the edition, and the server returns the final count to confirm.
- **The no-membership declaration** is stored and honoured in every edit path.
- **The self-service song editor** offers Spotify reselection and clears a stale link when the text changes.
- **Staff-added players** are no longer recorded as having accepted the privacy statement and terms; they are informed by email instead.
- **Sponsors** get website validation, a delete action and an invoice amount per sponsor.
- **Check-in audit entries** carry their edition.
- **The staff overview** shows real progress, upcoming matches and the latest registrations. Today those parts are hard-coded placeholders.
- **Out of scope:** refunds (see `mollie-refunds`) and multi-edition scoping (see `tournament-editions`).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `player-crm`:
  - manual add uses full seat availability;
  - reactivation is capacity-checked;
  - check-in is limited to confirmed players;
  - sponsored edits are no longer blocked.
- `sponsors`: allowance cannot drop below assigned players; website validation, delete and invoice amount.
- `audit-log`: entries carry their edition.
- `staff-overview`: live progress instead of placeholders.
- `player-broadcasts`: recipients equal the previewed list.
- `player-registration`: the no-membership declaration is stored.
- `player-self-service`: the update rules honour no-membership and the song link.

## Impact

- **Backend:** in `backend/public/index.php`, the player, sponsor, broadcast and self-service routes, plus a shared `availableSeats()` helper.
- **UI:** `Communications`, `Players` and `PlayerSelfService`.
- **Schema:** migration (next free number) (`players.no_association_membership`).
- **Tests.**
