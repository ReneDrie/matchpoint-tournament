# Design: protect-live-bracket

## Context

`PUT /draw` replaces every slot, resets the status to draft and deletes the matches. `POST /draw/publish` deletes the matches and rebuilds them. `PATCH /tournaments/{id}` deletes the matches when capacity changes. `POST /matches/{id}/winner` locks the match row. A different winner triggers `clearDownstreamResult()`.

## Goals / Non-Goals

**Goals:**

- No code path except reset removes results.
- Concurrent staff cannot silently overwrite each other.

**Non-Goals:**

- Incremental slot PATCH. That is a backlog P1 optimisation and can follow on top of versioning.

## Decisions

- **Version column.** `draws.version INT` is incremented on each save and returned in the payload. PUT includes `version`. We chose a version over `updated_at` because it avoids clock and precision issues.
- **Reset endpoint.** `POST /api/admin/tournaments/{id}/draw/reset` with `{confirm: "<edition name>"}`. It runs in a single transaction: delete matches, delete `schedule_items` where `is_automatic=1`, set status to draft, increment the version and write an audit entry. Matching by title was rejected because it is fragile; the existing `is_automatic` flag is used instead.
- **Expected state.** The winner body becomes `{winner_player_id, expected_winner_player_id|null}`. A mismatch returns 409 with `matchPayload`. A correction is then an explicit second step, where the user picks again with the correct expected state.
- **Impact preview.** A `GET /matches/{id}/correction-impact?winner=` endpoint walks `next_match_id` the same way `clearDownstreamResult` does, but read-only. The preview and the clear share one walker function.
- **Host refresh.** The host view polls with the same visibility-aware poller introduced in `fix-event-day-displays`.

## Risks / Trade-offs

- [The 409 adds a step for a legitimate correction] → The 409 response shows the current state, and staff re-tap with the correct context. That is acceptable friction for a destructive action.
