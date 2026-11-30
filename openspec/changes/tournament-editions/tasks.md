# Tasks

## 1. Data and API

- [ ] 1.1 Migration (next free number) (`is_active` + unique guard, consent URLs); mirror in `schema.sql`; verify migration test
- [ ] 1.2 Create/copy and activate endpoints with audit; verify integration tests incl. Host 403
- [ ] 1.3 Replace all `tournament_id` fallbacks with `requireTournamentId()`; verify grep test and 422 tests per route

## 2. UI

- [ ] 2.1 Edition switcher and `adminFetch` scoping in `TournamentApp`; verify browser check switching editions
- [ ] 2.2 Consent versions/URLs in Settings and links on the registration form; verify registration stores the new version
- [ ] 2.3 Update `docs/IMPLEMENTATION_STATUS.md` and README endpoint list

## 3. Past editions

- [ ] 3.1 Edition slug (new numbered migration) and `?editie=` support on the public tournament feed, limited to completed or active editions; verify integration tests incl. the 404 and the personal-data check
- [ ] 3.2 Past-edition list on `/toernooi` without polling for completed editions; verify browser check
