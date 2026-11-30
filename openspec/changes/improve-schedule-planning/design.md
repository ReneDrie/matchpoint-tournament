# Design: improve-schedule-planning

## Context

- Plan nu runs in `backend/public/index.php` (around lines 1206–1259).
- Conflict detection is around lines 335–363 and compares each sorted entry only with its predecessor.
- `Schedule.tsx:163` sorts on a non-existent field.

## Goals / Non-Goals

**Goals:**

- Realistic schedules.
- Complete conflict reporting.

**Non-Goals:**

- An optimisation solver.
- Delay propagation.

## Decisions

- **Exclude byes.** Plan nu filters to `is_bye = 0 AND status <> 'complete'`.
- **Default start.** `GET /schedule` returns `next_round_default_start` per round as `MAX(end)` of the previous round's entries, falling back to the tournament start.
- **Cadence.** Compute the last break end from existing tournament-wide breaks before the plan start, instead of resetting to the round start.
- **Conflicts.**
  - Use an interval sweep per court and per player that reports all pairs, which is O(n log n) at 255 matches.
  - Add tournament-wide items as blockers on every court.
  - Check feeder order through `next_match_id`.
- **Lane sort.** Use a shared `entryStart()` helper that returns `scheduled_at ?? starts_at`, typed so that `tsc` passes.

## Risks / Trade-offs

- [More conflicts become visible on existing schedules] → This is intended. Conflicts are warnings, not blockers.
