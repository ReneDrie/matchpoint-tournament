# Proposal: protect-live-bracket

## Why

On event day, a single click can erase the tournament:

- "Opnieuw publiceren" stays enabled on a published draw and runs `DELETE FROM matches`, which loses every result, court and time.
- Any draw slot edit (PUT) and any capacity change in settings also delete all matches.
- Two Administrators editing the draw overwrite each other silently, because each save replaces the whole array.
- The Host matches view never refreshes. Host B, who has not seen Host A's result, can tap the other player. The server treats that as a correction and wipes downstream results, and the modal shows no correction warning.

The status doc's next step, "integratietests voor bracketprogressie", should lock in the safe behaviour rather than the current one.

## What Changes

- Once a draw is published, slot edits, re-publish and capacity changes are refused. A separate Administrator-only **reset draw** action requires typing a confirmation and lists how many results will be lost.
- Draw saves carry a version. A stale save returns 409 and the editor reloads.
- When a draw save fails, the editor rolls back to the server state.
- Draw reset also removes automatic schedule breaks tied to the old bracket.
- Winner entry sends the expected current winner. If it does not match, the server returns 409 instead of silently correcting.
- A correction shows which later results will be cleared before the user confirms.
- The Host matches view refreshes every 10 s and right after each mutation.
- Staff can clear a result entered by mistake and record a walkover.
- Cancelling a placed player frees the position in a draft draw, or flags the match after publish.
- Results can only be changed while the tournament is live.
- Bracket progression integration tests: publish, byes, advancement, correction, stale-tap conflict and reset.
- Out of scope: offline behaviour of the Host view (see `host-view-resilience`).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `tournament-draw`: publish lock, explicit reset, versioned saves, withdrawn players.
- `match-results`: expected-state check, correction impact preview, staff view refresh, clear result, walkover, live-only changes.
- `tournament-settings`: capacity cannot change on a published draw or below confirmed players; deadline not after start.

## Impact

- `backend/public/index.php`: draw PUT and publish, the new reset route, the winner route, the tournament PATCH.
- `Draw.hooks.ts`, `Draw.tsx`, `Matches.hooks.ts`, `MatchWinnerModal.tsx`.
- Migration (next free number), which adds `draws.version`.
- Integration tests.
- Priority: P0, since it protects event-day data.
