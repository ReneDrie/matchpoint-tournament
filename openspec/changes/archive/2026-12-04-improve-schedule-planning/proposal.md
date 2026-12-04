# Proposal: improve-schedule-planning

## Why

The scheduler works, but it produces programmes that are unrealistic or misleading:

- **Byes take up court time.** "Plan nu" also schedules bye matches that are already complete. With 200 players in a 256-player draw, 56 empty 3-minute court slots appear in the planning and on `/toernooi`.
- **Court lanes are out of time order.** Lanes sort on `starts_at`, but matches only have `scheduled_at` (TS2339). After a swap or override, a lane is no longer chronological.
- **Every round starts at the tournament start time.** Rounds are planned from the tournament start rather than continuing after the previous round. The 30/5 break cadence also restarts in every round.
- **Some conflicts go undetected:**
  - matches planned during a tournament-wide break;
  - a later-round match starting before its feeder match ends;
  - more than one overlap per entry.
- **Reordering is hard on tablets.** It relies on HTML5 drag-and-drop, which is unreliable on touch devices.

The status doc still says "Wedstrijden en Planning hebben nog een placeholderinterface". That line is stale: both screens are complete. We will correct it.

## What Changes

- Plan nu skips bye and already-completed matches.
- Plan nu defaults its start time to the end of the last planned entry of the previous round.
- The break cadence counts across rounds, from the last break.
- Court lanes sort chronologically by their effective start time.
- Conflict detection gains the missing cases above and reports every overlap.
- Move up and down controls are added as a touch-friendly alternative to drag-and-drop.
- Out of scope: automatic re-planning after delays.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `match-scheduling`:
  - round planning skips byes and continues after the previous round;
  - the break cadence spans rounds;
  - conflict detection is extended;
  - lanes are chronological and can be reordered by touch.

## Impact

- The plan and conflict code in `backend/public/index.php`.
- `Schedule.tsx`, `PlanScheduleModal.tsx`.
- Tests.
- Status doc correction.
