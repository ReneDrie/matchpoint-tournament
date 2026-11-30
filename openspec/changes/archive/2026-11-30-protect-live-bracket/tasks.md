# Tasks

## 1. Characterise current progression

- [x] 1.1 Add integration tests for publish (32 draw → 31 matches, links), bye advancement and winner advancement; verify they pass against current code

## 2. Draw lock, reset and versioning

- [x] 2.1 Migration (next free number): `draws.version` (`schedule_items.is_automatic` already exists); mirror in `schema.sql`; verify migration on a seeded DB
- [x] 2.2 Refuse PUT and publish on published draws; add `POST /draw/reset` with confirmation and audit; verify integration tests including Host 403
- [x] 2.3 Versioned PUT with 409 on stale version; editor reloads and reverts on failure; verify a two-session test and a UI check in the browser
- [x] 2.4 Replace the "Opnieuw publiceren" button with "Loting resetten" dialog showing result count; verify in the browser

## 3. Winner entry

- [x] 3.1 Add `expected_winner_player_id` handling and 409 response; verify stale-tap and double-tap tests
- [x] 3.2 Add correction-impact endpoint sharing the downstream walker and show it in `MatchWinnerModal`; verify test and browser check
- [x] 3.3 Poll the staff matches view every 10 s with visibility pause; verified with a browser plus a second API session acting as the other device

## 4. Settings

- [x] 4.1 Block capacity change on published draw and below confirmed + reserved seats; wrap the change in a transaction; verify tests
- [x] 4.2 Update `docs/IMPLEMENTATION_STATUS.md` (section 3 and section 5 bracket tests) and set the next step

## 5. Undo, walkover and withdrawals

- [x] 5.1 Clear-result endpoint and UI action sharing the downstream walker; verify integration tests incl. the bye-match 409
- [x] 5.2 Refuse result mutations unless the draw is published and the edition is live; verify a 409 test on an archived edition
- [x] 5.3 Walkover result type (new numbered migration if a column is needed) shown on staff and public views; verify integration test and browser check
- [x] 5.4 Free the draw position when a placed player is cancelled in draft; flag the match after publish; verify tests for both and that draft autosave no longer fails
- [x] 5.5 Reject a registration deadline after the start time; verify a 422 test
