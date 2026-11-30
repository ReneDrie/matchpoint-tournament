# Proposal: host-view-resilience

## Why

The plan says of the Host view: "offline support remains". Two other changes each assumed the other would cover it, so nothing does. The matches screen is where winners are entered on venue wifi, and today:

- it shows no sign that the connection is gone;
- a tap during an outage fails with a generic error, and the Host cannot tell whether the result was saved;
- reloading without network shows an empty screen, so the Host cannot even read who plays next.

## What Changes

- The staff matches and schedule views show a connection indicator and the time of the last successful update.
- The last loaded matches and schedule are kept on the device and shown read-only, marked as possibly outdated, when the network is gone or the page is reloaded offline.
- While offline, winner entry is disabled with a clear message. Nothing is queued.
- After a failed winner submission the view states plainly that the result was not saved and re-checks the match as soon as the connection returns.
- A manual "opnieuw synchroniseren" action.
- Out of scope: queueing winner taps offline. That needs idempotency keys and conflict handling beyond `protect-live-bracket`, and is only worth it if venue tests show long outages.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `match-results`: adds offline read-only behaviour and unambiguous save feedback for the staff match view.

## Impact

- `Matches.hooks.ts`, `Matches.tsx`, `MatchWinnerModal.tsx`, `Schedule.hooks.ts`.
- Reuses the `usePolledResource` poller from `fix-event-day-displays`, which must land first.

Backlog priority: P0 #4 (event-day offline), staff part.
