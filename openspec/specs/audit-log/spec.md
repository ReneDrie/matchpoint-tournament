# audit-log Specification

## Purpose

Records sensitive staff and system actions so Administrators can trace who changed what and when.

## Requirements

### Requirement: Record sensitive mutations

The system SHALL record an audit entry with action, entity, acting user, tournament, payload and IP for authentication events and mutations of staff, settings, courts, players, sponsors, draw, matches, schedule, slides, waitlist and broadcasts.

#### Scenario: Winner recorded

- **WHEN** a Host records a match winner
- **THEN** an audit entry identifies the Host, the match and the winner

### Requirement: Audit log viewer

Administrators SHALL be able to browse the audit log at `/beheer/auditlog` with server-side pagination (10–100 per page) and filters on action, entity type and date range; Hosts SHALL receive 403.

#### Scenario: Invalid date range

- **WHEN** `date_from` is after `date_to`
- **THEN** the response is 422

#### Scenario: Host opens audit log

- **WHEN** a Host requests the audit log
- **THEN** the response is 403

### Requirement: No credentials in audit entries

Failed-login audit entries SHALL only store the attempted identifier when it is a syntactically valid email address, and audit payloads SHALL never contain passwords or tokens.

#### Scenario: Password typed in email field

- **WHEN** a login fails with `Hunter2!secret` in the email field
- **THEN** the audit entry stores no identifier

### Requirement: Entries carry their edition

Every audit entry about edition data, including check-in and check-out, SHALL store the edition so that filtering by edition shows it.

#### Scenario: Check-in entry

- **WHEN** a Host checks a participant in
- **THEN** the audit entry is found when filtering on that edition
