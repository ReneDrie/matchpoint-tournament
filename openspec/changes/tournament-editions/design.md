# Design: tournament-editions

## Context

`tournaments` already has a `status`. Admin routes read `tournament_id` from the query or body and fall back to `1`.

## Goals / Non-Goals

**Goals:**

- Safe multi-edition operation.
- Real consent versioning.

**Non-Goals:**

- Running two editions live in parallel.

## Decisions

- **Active flag.** `is_active` uses a generated column `active_key = IF(is_active, 1, NULL)` with a UNIQUE index, so the database itself guarantees a single active edition.
- **Edition context in the UI.** The edition is stored in `TournamentApp` state and in the URL query (`?editie=`), so deep links keep their context. A shared `adminFetch` adds `tournament_id`.
- **Removing the fallback.** Replace each `?? 1` with a `requireTournamentId()` helper. A grep test guards against new fallbacks.
- **Reuse.** The `publicTournament()` helper from `fix-event-day-displays` switches to `is_active`.

## Risks / Trade-offs

- [Wide change across hooks] → Land it behind one shared fetch helper and test every admin route for the 422 behaviour.
