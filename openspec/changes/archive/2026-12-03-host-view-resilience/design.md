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

## Decisions taken during implementation

- **Offline reload needs the page shell.** The design rules out a service worker for the whole staff app. The existing worker (`public/display-sw.js`) now also covers only `/beheer/wedstrijden/` and `/beheer/planning/`, the same way as the public screens. Those pages are static HTML without data, and their data comes from the per-user cache.
- **Session offline.** When `/api/auth/me` cannot be reached (network error or no answer within 15 s), the app restores the user remembered on the device (`id`, `name`, `role`; no email or CSRF token).
  - Such a user cannot change anything: without a token, writes are disabled (`sessionConfirmed`).
  - The session is re-checked on `online` and every 15 s. A 401/403 clears the device and shows the login screen.
- **Cache keys and clearing** (`shared/staffCache.ts`).
  - Keys are `matchpoint:feed:staff:<user>:<edition>:<matches|schedule>`.
  - Logout clears them before the server call, so offline logout also wipes the device.
  - A different user logging in clears the previous user's data first. Public feed caches are not touched.
- **Request timeout.** Venue wifi can swallow requests without an error. `usePolledResource` now aborts each poll after 15 s (`REQUEST_TIMEOUT_MS`), so the screen turns offline instead of staying on "Live". The winner save uses the same limit.
- **"Onbevestigd".**
  - Set only when a save got no answer (network error, abort or timeout). A refusal by the server keeps the existing behaviour.
  - The match is locked until a refresh that was _sent_ after the failure is answered. `usePolledResource` now reports `requestedAt` for this, so a poll already in flight cannot unlock it with older data.
  - The lock and its message are derived rather than cleared by effects, so they disappear on their own.
- **Read-only gating.**
  - Matches: taps are allowed but only show the offline message; no dialog opens and nothing is sent.
  - Schedule: the editing controls are hidden ("Plan nu", items, drag and drop).
  - The schedule view now also refreshes every 10 s, like the matches view.
- **Verification.**
  - Vitest covers cache clearing, offline taps (no request), the unconfirmed flow and the poll timeout.
  - In headless Chrome on a production build under `/tournament`:
    - with the API paused (requests hang), the screen went offline and taps sent nothing;
    - with the web server also down, a reload showed the cached matches read-only under the restored Host;
    - a winner confirmed while the API hung became "Onbevestigd", and after reconnecting showed the server's state (not saved);
    - logout left nothing in storage.
  - The in-app browser was used for the schedule view's offline toggle.
