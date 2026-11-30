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

## Decisions taken during implementation (30 November 2026)

- **Body field names.** The winner route keeps `winner_id` and adds a required `expected_winner_id` (null when the client saw no winner) and `result_type` (`played` or `walkover`). A missing `expected_winner_id` is 422, so an old client cannot skip the check. The same tap twice is a no-op even when the second tap still expects "no winner".
- **`matches.result_type`** (`played`, `bye`, `walkover`) is the one new match column; the migration backfills it. Reset counts results as decided matches that are not byes.
- **Impact endpoint without `?winner=`.** What a correction or clear removes does not depend on which player is picked, so `GET /matches/{id}/correction-impact` takes no parameter.
- **Interim poller.** `fix-event-day-displays` has not landed, so the matches view uses a small visibility-aware `usePolling` hook in `app/components/shared/usePolling.ts`. `fix-event-day-displays` should fold it into `usePolledResource` (backoff, cache) and switch this view over.
- **Withdrawals.** A move away from `confirmed` in a draft draw frees the position (not only cancelled/refunded), because the draft save refuses any non-confirmed player. After publish only cancelled and refunded players are flagged. The walkover flag is computed in the matches payload, not stored. A reset also frees positions of players who withdrew while the draw was published; without that the next draft save is refused.
- **Results open** while the draw is published and the edition is not `completed` or `archived`, as the spec says. The matches payload carries `results_open` so the UI can say why taps are disabled.
- **Publish** locks the draw row and refuses when matches still exist, so two simultaneous publishes cannot both build a bracket.

## Risks / Trade-offs

- [The 409 adds a step for a legitimate correction] → The 409 response shows the current state, and staff re-tap with the correct context. That is acceptable friction for a destructive action.
