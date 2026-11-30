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

An Administrator SHALL be able to add a participant without payment, either as a regular confirmed player or as a sponsor-package player. The required fields and the age rule of public registration SHALL apply, with a KNLTB number or both strengths required. An email that already has an active registration SHALL be refused with 409, as SHALL any add once confirmed players reach capacity. The sponsor's package limit SHALL be enforced.

#### Scenario: Sponsor package full

- **WHEN** an Administrator adds a player to a sponsor whose package allowance is used up
- **THEN** the response is 409

#### Scenario: Duplicate email

- **WHEN** an Administrator adds a participant whose email already has an active registration
- **THEN** the response is 409

### Requirement: Edit participant and status

An Administrator SHALL be able to edit participant details and set status to `payment_pending`, `confirmed`, `cancelled` or `refunded`.

#### Scenario: Host edits a participant

- **WHEN** a Host calls the participant PATCH endpoint
- **THEN** the response is 403

### Requirement: Check-in

Administrators and Hosts SHALL be able to check participants in and out on event day.

#### Scenario: Check in

- **WHEN** a Host checks in a participant
- **THEN** the participant shows a check-in time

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
