# Proposal: fix-event-day-displays

## Why

The venue screens fail in ways that the status doc marks as ✅:

- **The `/presentatie` slideshow stops after one slide.** The auto-advance timer only re-arms when the duration or slide count changes, and with equal durations neither changes.
- **The offline indicator and "laatst bijgewerkt" are never rendered.** They are computed but nothing displays them.
- **Images between 2 and 10 MB fail.** PHP's default 2 MB upload limit applies, and the only feedback is a generic error.
- **`/presentatie` and `/toernooi` can show different editions.** Their feeds select the tournament with different queries.
- **Both pages poll everything, and nothing survives a reload.** Every poll fetches all data with `no-store`, overlapping requests are not prevented, and polling continues in hidden tabs. A reload without wifi shows nothing.

These issues fall under backlog priorities P0 #2 (conditional polling) and P0 #4 (event-day offline).

## What Changes

- Fix the slideshow so it advances on every slide's own duration. New slides default to the edition's `default_slide_seconds`.
- Render a connection state and a "laatst bijgewerkt" time on `/presentatie` and `/toernooi`.
- Select the public edition with one shared rule for every public feed.
- Polling:
  - add ETag and `If-None-Match` support with `304 Not Modified`;
  - make polls sequential, never overlapping;
  - back off with jitter on errors;
  - slow down when the tab is hidden.
- Cache the last good feed locally so that a reload without network shows the cached data, clearly marked as stale.
- Make the upload limit explicit:
  - set PHP `upload_max_filesize` and `post_max_size`;
  - return 413 with a clear message when a file is too large.
- Slide updates only change the supplied fields, and sponsor slides must point at an active sponsor of the edition.
- Out of scope: Server-Sent Events, WebSockets, and the staff views (see `host-view-resilience`).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `live-presentation`: the presentation route requirement is rewritten (advance, status, cache); adds default slide duration and upload limit feedback.
- `public-tournament-page`: auto-refresh is rewritten (conditional, cached, last updated); adds consistent edition selection.

## Impact

- `LivePresentation.hooks.ts` and `LivePresentation.tsx`
- `PublicTournament.hooks.ts` and `PublicTournament.tsx`
- A new shared poller in `app/components/shared/`
- `/api/public/live` and `/api/public/tournament-page`
- The global headers in `backend/public/index.php`
- A PHP ini for the Docker image and for TransIP
- Tests
