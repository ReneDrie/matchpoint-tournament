# Design: host-view-resilience

## Context

`fix-event-day-displays` introduces `usePolledResource` with a local cache for the public displays. `protect-live-bracket` makes the staff matches view poll every 10 seconds and adds expected-state winner entry, so a retried tap can no longer overwrite silently.

## Goals / Non-Goals

**Goals:**

- A Host always knows whether they are looking at live data and whether a tap was saved.

**Non-Goals:**

- Offline writes.
- A service worker for the whole staff app.

## Decisions

- **Reuse the shared poller** with a staff cache key per user and edition. The cache holds names, numbers, courts and times only, which the matches payload already limits itself to.
- **Clear on logout** and when a different user logs in, because the device may be shared.
- **No queue.** A queued winner tap that lands after someone else corrected the match is exactly the silent-overwrite case `protect-live-bracket` removes. Read-only offline gives most of the value without that risk.
- **Pending state per match.** After a failed submission the match is marked "onbevestigd" locally and locked until one successful reload of it.

## Risks / Trade-offs

- [Hosts cannot record results during an outage] → The event-day runbook in `production-operations` covers paper score sheets and entering results afterwards.
- [Personal data in browser storage on shared tablets] → Names and numbers only, cleared on logout, and the 12-hour session limit still applies.
