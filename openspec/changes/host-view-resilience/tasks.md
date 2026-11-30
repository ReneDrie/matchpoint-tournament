# Tasks

## 1. Staff views

- [x] 1.1 Use `usePolledResource` with a per-user cache in `Matches.hooks.ts` and `Schedule.hooks.ts`, cleared on logout; verify a unit test for cache clearing and a reload-offline check in the browser
- [x] 1.2 Connection indicator, last-updated time and resynchronise action on both views; verify by toggling offline in the browser
- [x] 1.3 Disable winner entry while offline with the explanatory message; verify no request is sent when tapping offline
- [x] 1.4 "Onbevestigd" state after a failed submission, with a forced reload of that match on reconnect; verify with a simulated timeout
- [x] 1.5 Add the paper fallback to `docs/RUNBOOK_EVENT_DAY.md` and update `docs/IMPLEMENTATION_STATUS.md` section 3 ("offline support")
