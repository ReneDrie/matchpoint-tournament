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

## Decisions taken during implementation

- **No extra frontend test runner.**
  - The timing logic lives in two framework-free modules: `shared/poller.ts` (`createPoller`, `nextPollDelay`) and `LivePresentation/slideshow.ts` (`createSlideshow`).
  - `tests/display-timers.test.mjs` tests both with Node's built-in test runner and fake timers. Node 24 runs the `.ts` files directly.
  - It is part of `npm test`. `production-operations` can still add a runner for component tests.
- **Slideshow.** Instead of re-keying a React effect, the slideshow is a timer chain: every change of slide arms the next timeout with that slide's own duration. New data from a poll only re-arms the timer when the current slide's duration changed. Otherwise a 10-second poll would keep restarting a 10-second slide.
- **Edition rule (`publicEdition()`).**
  - The most recent edition (by `starts_at`) with status `registration` or `live`. If there is none, the most recent `completed` one, so `/toernooi` keeps showing results after the event.
  - Used by `/api/public/tournament`, `/api/public/live` and `/api/public/tournament-page`.
  - The registration endpoints keep selecting an edition with status `registration`.
- **ETag.**
  - A SHA-256 of the response JSON (32 hex characters) with `Cache-Control: no-cache`.
  - `refreshed_at` was removed from both feeds; otherwise every response would differ. The client shows its own receive time.
  - A `-gzip`/`-br` suffix added by Apache is ignored when comparing.
  - CORS allows `If-None-Match`, exposes `ETag` and caches the preflight for 10 minutes. In production frontend and API share an origin, so there is no preflight.
- **Poller and cache.**
  - `usePolledResource` stores `{data, etag, receivedAt}` under `matchpoint:feed:<key>` in `localStorage`, only for the public feeds.
  - The cache is read after mount, so the pre-rendered HTML matches the first render.
  - Errors back off 10 → 20 → 40 → 60 s with ±20% jitter. Hidden tabs poll every 60 s; becoming visible or going `online` polls at once.
  - The staff matches view now uses the same hook without a cache. `replace()` ignores a poll that started before a save. `usePolling` is removed.
- **Reload with no network: a service worker for the venue screens** (added after review, with your approval).
  - `public/display-sw.js` is registered from `/presentatie` and `/toernooi` in production builds only. Its scope is the base path.
  - The two pages: network first, with the cached copy as fallback.
  - `/_next/static/` build files, including the fonts that stylesheets load: cache first. On install and on every online visit the worker reads the page HTML and CSS, stores the build files they reference, and deletes build files no display page uses any more.
  - `api/uploads/`: cache first, at most 80 files.
  - API data is never cached by the worker; the pages keep their own feed in `localStorage`. Staff screens and the API pass straight through.
  - A redirected response is never stored, because it cannot answer a navigation.
  - Tested on a production export under `/tournament` in an isolated headless Chrome: with web server and API both stopped, `/presentatie` and `/toernooi` reload with styling, cached data and the offline notice. A page needs one online visit before its data can be shown offline.
  - The in-app browser pane blocks service workers, so it was not used for this check.
- **Uploads.**
  - `uploadedFile()` returns 413 for `UPLOAD_ERR_INI_SIZE`/`FORM_SIZE`, for files over the limit, and when PHP dropped an oversized body (no `$_FILES`, but a large `Content-Length`).
  - PHP allows 12 MB per file and 13 MB per request; the app limit stays 10 MB.
  - The admin screen refuses files over 10 MB before uploading. The sponsor-logo route uses the same helper (2 MB, now 413 instead of 422).
- **Slides.**
  - `POST` and the image upload take `default_slide_seconds` when no duration is given.
  - `PATCH` changes only supplied fields and merges `subtitle`/`body`/`round_number` into the existing content. The admin toggle now sends only `is_active`.
  - Sponsor slides (create and update) need an active sponsor of the same edition. The live feed leaves out sponsor slides whose sponsor is inactive.
