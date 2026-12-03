# player-crm Specification

## Purpose

Gives staff an overview of participants and lets Administrators manage registrations, check-in and exports outside the public flow.

## Requirements

### Requirement: Participant overview

Administrators and Hosts SHALL see all participants of the edition with search and status filter.

#### Scenario: Filter on confirmed

- **WHEN** staff filter on status `confirmed`
- **THEN** only confirmed participants are listed

### Requirement: Manual participant registration

An Administrator SHALL be able to add a participant without payment, either as a regular confirmed player or as a sponsor-package player. The same field, age and duplicate-email rules as public registration SHALL apply. Regular players SHALL only be added when a seat is available under the same availability rule as public registration (confirmed players, live reservations, open invitations and sponsor-reserved seats). Sponsor-package players SHALL use their sponsor's unused allowance.

#### Scenario: Sponsor package full

- **WHEN** an Administrator adds a player to a sponsor whose package allowance is used up
- **THEN** the response is 409

#### Scenario: Duplicate email

- **WHEN** an Administrator adds a participant whose email already has an active registration
- **THEN** the response is 409

#### Scenario: Last seat held by a checkout

- **GIVEN** the only free seat is held by a live 15-minute payment reservation
- **WHEN** an Administrator adds a regular player
- **THEN** the response is 409

### Requirement: Edit participant and status

An Administrator SHALL be able to edit participant details and set status to `payment_pending`, `confirmed`, `cancelled` or `refunded`.

#### Scenario: Host edits a participant

- **WHEN** a Host calls the participant PATCH endpoint
- **THEN** the response is 403

### Requirement: Check-in

Administrators and Hosts SHALL be able to check `confirmed` participants in and out on event day; check-in of any other status SHALL respond 409.

#### Scenario: Check in

- **WHEN** a Host checks in a confirmed participant
- **THEN** the participant shows a check-in time

#### Scenario: Cancelled participant

- **WHEN** a Host checks in a cancelled participant
- **THEN** the response is 409

### Requirement: Participant export

Administrators SHALL be able to export all participants of the edition as CSV or XLSX, with a frozen header row and typed dates in XLSX. In CSV, any cell starting with `=`, `+`, `-`, `@`, tab or carriage return SHALL be prefixed with a single quote. Every export SHALL be recorded in the audit log with format, filters and row count. Hosts SHALL receive 403.

#### Scenario: Host exports

- **WHEN** a Host requests the export
- **THEN** the response is 403

#### Scenario: Formula in a name

- **WHEN** a participant named `=HYPERLINK("http://x","y")` is exported to CSV
- **THEN** the cell value starts with `'=` and is not evaluated by spreadsheet software

#### Scenario: Export audited

- **WHEN** an Administrator exports 120 participants as XLSX
- **THEN** an audit entry records the format, filters and 120 rows

### Requirement: Minimal participant data for Hosts

The participant list for Hosts SHALL contain name, player number, registration status, check-in state and phone number only. Email address, date of birth, KNLTB number and playing strengths SHALL only be returned to Administrators.

#### Scenario: Host loads participants

- **WHEN** a Host requests the participant list
- **THEN** no email address, date of birth or KNLTB number is in the response

### Requirement: Reactivation respects capacity

Changing a participant from `cancelled`, `refunded` or `expired` to `confirmed` SHALL require an available seat (or sponsor allowance for sponsor-package players).

#### Scenario: Reactivate into a full edition

- **GIVEN** the edition is full
- **WHEN** an Administrator sets a cancelled player back to confirmed
- **THEN** the response is 409

### Requirement: Sponsor limit only on (re)linking

The sponsor allowance SHALL only be checked when a player is newly linked to a sponsor or moved to another sponsor, never when editing other fields or cancelling.

#### Scenario: Cancel player of inactive sponsor

- **GIVEN** a sponsor was deactivated
- **WHEN** an Administrator cancels one of its players
- **THEN** the cancellation succeeds

### Requirement: Consent for staff-added participants

A participant added by staff SHALL NOT be recorded as having accepted the privacy statement or terms. The system SHALL record that staff added them and SHALL email the participant the applicable privacy statement and terms with a manage link.

#### Scenario: Sponsor player added by staff

- **WHEN** an Administrator adds a sponsor-package player
- **THEN** the record shows "added by staff" instead of an acceptance time, and the player receives an email with the privacy statement and terms
