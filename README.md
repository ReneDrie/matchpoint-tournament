# Matchpoint Tournament

A tournament CRM for paid player registration, staff operations, a 256-player knockout draw, court scheduling, sponsors and a public live presentation.

## Local preview

The interface runs at `http://localhost:3000`:

```bash
npm install
npm run dev
```

Use the navigation to preview the dashboard, player CRM, one-tap score entry, scheduling, sponsors and presentation mode. Use **Inschrijfpagina** at the bottom of the navigation to open the public registration flow. The form reads the active edition and price from the PHP API.

The application uses normal, directly addressable routes:

- `/` and `/inschrijven` — public registration
- `/inschrijven/bevestiging` — veilige betaalstatus en bevestiging
- `/beheer` — staff overview
- `/beheer/deelnemers`
- `/beheer/loting` — manual draw editor for Administrators
- `/beheer/wedstrijden`
- `/beheer/planning`
- `/beheer/sponsors`
- `/beheer/presentatie`
- `/beheer/email` — handmatige e-mails aan gefilterde of geselecteerde deelnemers
- `/beheer/auditlog` — doorzoekbare activiteiten- en wijzigingshistorie voor Administrators
- `/presentatie` — openbare fullscreen livepresentatie
- `/toernooi` — publiek programma, gepubliceerd knock-outschema, uitslagen en sponsors
- `/beheer/instellingen` — Administrator settings and court management
- `/beheer/uitnodiging` — veilige activatie van een Administrator- of Host-account
- `/beheer/wachtwoord-herstellen` — veilige wachtwoordherstel-flow voor staff

For the TransIP build, set `NEXT_PUBLIC_BASE_PATH=/tournament`; the same routes are then published below `/tournament`.
De openbare inschrijfpagina verbergt de snelkoppeling naar de beheeromgeving automatisch in productie. Zet `NEXT_PUBLIC_SHOW_ADMIN_SHORTCUT=true` alleen wanneer die koppeling bewust in een testomgeving zichtbaar moet zijn.

React-componenten staan per domein in `app/components/<ComponentName>/`. Componentgebonden state en API-acties staan in een naastgelegen `<ComponentName>.hooks.ts`-bestand; gedeelde types, configuratie en routinghelpers staan in `app/components/shared/`.

De openbare inschrijfcapaciteit houdt ongebruikte spelersplekken van actieve sponsors automatisch apart. Een sponsorplek komt pas beschikbaar voor reguliere inschrijving wanneer de sponsor wordt gedeactiveerd of de pakketlimiet wordt verlaagd.

## Codekwaliteit

Het project gebruikt ESLint voor React/TypeScript-codekwaliteit en Prettier voor consistente opmaak. Gebruik tijdens ontwikkeling:

```bash
npm run check       # ESLint, opmaak en TypeScript controleren
npm run lint:fix    # automatisch herstelbare ESLint-regels toepassen
npm run format      # alle ondersteunde bestanden formatteren
npm test            # build, gerenderde pagina's, frontend-unittests (Vitest) en PHP-unittests
npm run test:unit   # alleen de frontend-unittests (hooks en timers, naast de componenten: *.test.ts)
npm run test:integration # geïsoleerde API/MySQL-tests (Docker)
npm run test:all    # reguliere en integratietests
```

GitHub Actions (`.github/workflows/ci.yml`) draait bij iedere push en pull request `npm run check`, `npm test`, de integratietests en de hersteloefening (`deploy/rehearsal/backup-restore-drill.sh`).

De integratietests gebruiken `docker-compose.integration.yml`, bouwen een geïsoleerde testdatabase op en ruimen die na afloop weer op. De fake betaalprovider is technisch afgeschermd en kan uitsluitend met `APP_ENV=testing` worden geactiveerd. Hetzelfde geldt voor `MAIL_OUTBOX_PATH`, waarmee de tests uitgaande mails (inclusief links) kunnen uitlezen.

Het berichtenlogboek (`email_messages`) bevat nooit tokens of links: `Matchpoint\Mail` weigert metadata-sleutels die op `_url` of `token` eindigen. Nieuwe berichttypen voeg je toe aan `Mail::MESSAGE_TYPES`; `tests/message-types.test.php` controleert dat.

## PHP/MySQL API

Create `.env` from `.env.example`, add a Mollie test API key, then run:

```bash
docker compose up --build
```

The API is available at `http://localhost:8080/api/health` and MySQL at port `3306`. The Docker build installs the official Mollie PHP client and initializes the schema automatically on a new database volume.

There is no seeded account. Create the first Administrator yourself, and apply new migrations to an existing database volume:

```bash
docker compose exec api php bin/create-admin.php you@example.nl "Your Name" 'a-password-of-12-chars'
docker compose exec api php bin/migrate.php
```

Operations: `backend/bin/backup.sh` and `backend/bin/restore.sh` (database plus uploads, with retention), the request log (`REQUEST_LOG_PATH`), `docs/RUNBOOK_EVENT_DAY.md` for the event day and `docs/STAGING_CHECKLIST.md` for acceptance on TransIP.

The implemented foundation endpoints are:

- `GET /api/health`
- `GET /api/public/tournament`
- `GET /api/public/live`
- `GET /api/public/tournament-page`
- `POST /api/registrations`
- `POST /api/waitlist` (antwoordt altijd `202 {joined:true}`, ook als het adres al op de lijst staat; de positie is alleen zichtbaar voor Administrators)
- `GET /api/waitlist/invitation?token={token}`
- `POST /api/players/access-link` (antwoordt altijd `202 {sent:true}`, ongeacht of het adres bekend is; alleen voor de actuele editie)
- `GET/PATCH /api/players/me` (eenmalige spelerlink van 30 minuten)
- `POST /api/payments/mollie-webhook`
- `GET /api/payments/status?token={token}`
- `POST /api/auth/login`
- `GET /api/auth/me`
- `POST /api/auth/logout`
- `POST /api/auth/password-reset/request`
- `GET /api/auth/password-reset?token={token}`
- `POST /api/auth/password-reset/complete`
- `POST /api/auth/invitations` (Administrator; rol `administrator` of `host`)
- `POST /api/auth/invitations/accept`
- `GET /api/admin/staff` en `PATCH /api/admin/staff/{id}` met verplicht `is_active: true|false` (Administrator; niet jezelf en niet de laatste actieve Administrator)
- `DELETE /api/admin/staff/{id}/sessions` (Administrator; logt het account overal uit, het blijft actief)
- `DELETE /api/admin/staff/invitations/{id}` (Administrator; trekt een openstaande uitnodiging in)
- `GET /api/admin/emails` en `POST /api/admin/emails/broadcast` (Administrator)
- `GET /api/admin/audit-log` met actie-, entiteits- en datumfilters (Administrator)
- `GET /api/admin/tournaments` (staff)
- `GET/PATCH /api/admin/tournaments/{id}` (Administrator)
- `GET/POST /api/admin/tournaments/{id}/courts` (Administrator)
- `PATCH/DELETE /api/admin/courts/{id}` (Administrator)
- `GET /api/admin/overview` (staff; voortgang, eerstvolgende wedstrijden en laatste inschrijvingen, alleen namen)
- `DELETE /api/admin/sponsors/{id}` (Administrator; alleen zonder gekoppelde spelers)
- `GET /api/admin/players` (staff; Hosts krijgen alleen naam, spelersnummer, status, check-in en telefoonnummer)
- `GET /api/admin/players/export?format=csv|xlsx` (Administrator; komt in de auditlog)
- `GET /api/admin/waitlist` (Administrator)
- `POST /api/admin/waitlist/{id}/invite` (Administrator)
- `DELETE /api/admin/waitlist/{id}` (Administrator)
- `POST/PATCH/DELETE /api/admin/sponsor-tiers` (Administrator)
- `GET/POST/PATCH /api/admin/sponsors` (Administrator)
- `POST /api/admin/sponsors/{id}/logo` (Administrator, veilige SVG-upload van maximaal 2 MB)
- `GET/PUT /api/admin/tournaments/{id}/draw` (Administrator)
- `POST /api/admin/tournaments/{id}/draw/publish` (Administrator)
- `GET /api/admin/matches?tournament_id={id}` (Administrator, Host)
- `POST /api/admin/matches/{id}/winner` (Administrator, Host)
- `GET /api/admin/tournaments/{id}/schedule` (Administrator, Host)
- `POST /api/admin/tournaments/{id}/schedule/plan` (Administrator)
- `PATCH /api/admin/matches/{id}/schedule` (Administrator)
- `POST/PATCH/DELETE /api/admin/.../schedule/items` (Administrator)
- `POST /api/admin/tournaments/{id}/schedule/swap` (Administrator)
- `GET/POST /api/admin/tournaments/{id}/slides` (Administrator)
- `POST /api/admin/tournaments/{id}/slides/upload` (Administrator)
- `PATCH/DELETE /api/admin/slides/{id}` (Administrator)
- `POST /api/admin/tournaments/{id}/slides/reorder` (Administrator)

Presentatieafbeeldingen staan persistent in `backend/public/uploads/presentation`. Houd deze map op TransIP schrijfbaar en neem hem mee in back-ups.

For local development only, the seeded administrator used for API testing is `info@matchpointtournament.nl` with password `LocalAdmin2027!`. Never reuse this password in production. Create or replace an administrator with:

```bash
docker compose exec api php bin/create-admin.php email@example.nl "Naam" "een-sterk-wachtwoord"
```

Database changes are numbered SQL files in `backend/database/migrations`, applied with `php bin/migrate.php` and recorded in `schema_migrations`. New local databases are initialized directly from `backend/database/schema.sql`, which always equals the result of all migrations; the integration tests enforce that.

See `docs/IMPLEMENTATION_STATUS.md` for the current progress and next implementation step. `docs/IMPLEMENTATION_PLAN.md` contains the architecture, decisions and complete phased roadmap.

## Production direction

Production is TransIP shared hosting (Apache, PHP 8.2+, MySQL 8) under `/tournament`, without Node at runtime:

- The frontend is a Next.js static export (`npm run build` → `out/`). The build fails without `NEXT_PUBLIC_API_URL`.
- Only `backend/public` is web-exposed, at `/tournament/api`. Code, Composer packages, SQL files and `.env` live outside the web root.
- `npm run release` assembles the upload folders in `release/`, and `docker-compose.transip.yml` serves that exact layout locally as a rehearsal.

The full procedure is in `docs/DEPLOYMENT_TRANSIP.md`.
