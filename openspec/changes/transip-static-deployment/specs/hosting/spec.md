## Purpose

Defines how Matchpoint Tournament is built, laid out and hardened so it runs on TransIP Apache/PHP/MySQL shared hosting under the `/tournament` base path.

## ADDED Requirements

### Requirement: Static frontend under base path

The production build SHALL produce static HTML, CSS and JS that work when uploaded below `/tournament`. Every documented route SHALL load directly via its URL, including on page refresh, and every asset reference SHALL include the base path.

#### Scenario: Deep link refresh

- **WHEN** a browser opens `https://<domain>/tournament/beheer/deelnemers` directly
- **THEN** the staff app loads that screen

#### Scenario: Logo under base path

- **WHEN** `/tournament/inschrijven` renders
- **THEN** the logo and favicon load from `/tournament/...`

### Requirement: Token pages work without a server runtime

Pages that receive tokens in the query string (`/inschrijven/bevestiging`, `/mijn-inschrijving`, `/beheer/uitnodiging`, `/beheer/wachtwoord-herstellen`) SHALL read them in the browser.

#### Scenario: Payment return

- **WHEN** Mollie redirects to `/tournament/inschrijven/bevestiging?token=…` on static hosting
- **THEN** the page shows the payment status for that token

### Requirement: Explicit API location

A production build SHALL fail when the API base URL is not configured, and the deployed frontend SHALL never call `localhost`.

#### Scenario: Missing API URL

- **WHEN** the production build runs without `NEXT_PUBLIC_API_URL`
- **THEN** the build fails with a clear message

### Requirement: Minimal exposed surface

Only the API front controller and uploaded public media SHALL be reachable over HTTP. Schema files, vendor code, CLI scripts and environment files SHALL NOT be served.

#### Scenario: Probe schema file

- **WHEN** a visitor requests `/tournament/api/../database/schema.sql` or `/tournament/api/vendor/autoload.php`
- **THEN** the response is 403 or 404 and no file content is returned

### Requirement: Security headers

All API and frontend responses SHALL carry `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` and a Content-Security-Policy that forbids framing.

#### Scenario: Header check

- **WHEN** `/tournament/api/health` is requested over HTTPS
- **THEN** the response includes all four headers

### Requirement: No error disclosure

The production API SHALL never include PHP warnings, stack traces or file paths in responses.

#### Scenario: Internal error

- **WHEN** an unexpected exception occurs in production
- **THEN** the response is 500 with a generic JSON message and the details go to the server log

### Requirement: Consistent time handling

PHP and MySQL SHALL use the same time zone (or UTC) for every stored and compared timestamp, so expiry windows (30-minute links, 12-hour sessions, 15-minute reservations) last exactly as specified.

#### Scenario: 30-minute link on production

- **WHEN** a manage link is issued
- **THEN** it is accepted at 29 minutes and rejected at 31 minutes

### Requirement: Reproducible schema upgrades

Applying all migrations in order to an empty database SHALL produce the same tables, columns, keys, foreign keys and indexes as `backend/database/schema.sql`. Applied migrations SHALL be recorded so that re-running the runner is a no-op.

#### Scenario: Fresh database via migrations

- **WHEN** `bin/migrate.php` runs on an empty database
- **THEN** a schema diff against `schema.sql` reports no differences

#### Scenario: Re-run

- **WHEN** the runner is executed twice
- **THEN** the second run applies nothing
