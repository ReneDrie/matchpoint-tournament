# Design: fix-event-day-displays

## Context

- Both hooks use `setInterval`.
- `/api/public/live` and `/api/public/tournament-page` each pick their own tournament.
- The API sends `Cache-Control: no-store` globally.

## Goals / Non-Goals

**Goals:**

- Venue screens that run unattended for a full day.
- Fewer requests and bytes.

**Non-Goals:**

- A service worker for staff screens. We start with read-only public displays only.

## Decisions

- **Slideshow timer.** Key the effect on `index` and `current.id` as well as the duration, so every advance arms the next timeout.
- **Test runner.** Unit tests here need the frontend test runner that `production-operations` task 1.2 adds; build that first.
- **Shared poller (`usePolledResource`).**
  - Uses chained `setTimeout`, so the next poll starts only after the previous one finishes.
  - Uses an `AbortController` on unmount.
  - Interval: 10 s when visible, 60 s when hidden.
  - On error: exponential backoff up to 60 s with ±20% jitter.
  - Stores `{data, etag, receivedAt}` in `localStorage`, wrapped in try/catch.
  - It is reused by the staff matches view in `protect-live-bracket`.
- **ETag.**
  - Computed as a hash of the response JSON, which is cheap at this size.
  - Public routes override the global header with `Cache-Control: no-cache` and support `If-None-Match` → 304.
  - We chose this over a version derived from `MAX(updated_at)` across tables because hashing needs no schema change. A version-based ETag can replace it later if profiling shows the JSON build itself is costly.
- **Edition selection.** A single function, `publicTournament($db)`. Once `tournament-editions` lands it uses `is_active`; until then it uses the rule in the spec.
- **Upload limits.**
  - Add `backend/php.ini` (`upload_max_filesize=12M`, `post_max_size=13M`) to the Docker image, and document `.user.ini` for TransIP.
  - Detect `UPLOAD_ERR_INI_SIZE` and `UPLOAD_ERR_FORM_SIZE` and return 413.

## Risks / Trade-offs

- [`localStorage` quota or private mode] → Wrap access in try/catch and degrade to in-memory only.
- [An ETag hash still builds the payload] → That is acceptable: the main saving is response bytes and client re-renders.
