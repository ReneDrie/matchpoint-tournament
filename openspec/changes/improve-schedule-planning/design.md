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

## Decisions taken during implementation

- **The lane sort was already fixed.** `Schedule.tsx` sorted on `scheduled_at` and `tsc` passed. The sort now goes through an exported `entryStart()` helper with the id as tie-breaker, so equal times keep a stable order.
- **Plan nu.**
  - It plans matches that are not `complete` and have no bye on either side.
  - It clears any court and time on the round's bye matches, so earlier plans with byes are cleaned up.
  - A round with nothing left to play answers 409.
  - The dialog counts only playable matches and preselects the first round that still has unplanned playable matches.
- **Default start.** `round_default_starts` holds, per round, the end of the previous round's last planned match, or the tournament start. The dialog uses it until the Administrator edits the time, and follows the round selection.
- **Break cadence across rounds** (`minutesSinceLastRest()`). The minutes already played since the last rest are counted from the later of:
  - the end of the last tournament-wide item;
  - the start of the day.

  The count starts at zero when nothing was played before the round, or when the gap since the last match of another round is at least one break long. An idle gap is a rest, so a lunch pause does not cause an immediate break. The planner then inserts a break after the wave that reaches the interval, as before, but never after the last wave: the remainder carries into the next round.

- **Conflicts** (`scheduleConflicts()`).
  - An interval sweep per court and per player reports every overlapping pair.
  - Tournament-wide items are checked against every planned match (`type: break`, with `match_id`).
  - Feeder order uses `next_match_id` (`type: feeder`, with the later match's id) and works without known players.
  - All conflicts stay warnings.
- **Touch reordering.** Each planned card gets "↑ Eerder" and "↓ Later" buttons that swap it with its neighbour in the lane through the existing swap endpoint, the same action as drag and drop. The clicks do not open the edit dialog.
- **Overview time fix (from `fix-crm-consistency`).** Planned match times are the tournament's local clock time, as entered, not UTC. The overview now shows them unchanged instead of converting from UTC, which showed them an hour late in winter.
