## ADDED Requirements

### Requirement: Create an edition

An Administrator SHALL be able to create a new edition, optionally copying settings, courts, sponsor packages and non-image slides from an existing edition, without copying players, results or emails.

#### Scenario: Copy 2026 to 2027

- **WHEN** an Administrator creates "2027" from "2026" with copy enabled
- **THEN** the new edition has the same courts and packages and no players

#### Scenario: Host creates edition

- **WHEN** a Host calls the create endpoint
- **THEN** the response is 403

### Requirement: Single active edition

Exactly one edition SHALL be active at a time; activating an edition SHALL deactivate the previous one, and all public pages SHALL use the active edition.

#### Scenario: Switch active edition

- **WHEN** an Administrator activates 2027
- **THEN** 2026 is no longer active and `/inschrijven`, `/toernooi` and `/presentatie` show 2027

### Requirement: Explicit edition scope for staff

Every staff request that reads or changes edition data SHALL identify the edition explicitly; the system SHALL respond 422 when it is missing instead of falling back to a default edition.

#### Scenario: Missing edition id

- **WHEN** `GET /api/admin/players` is called without an edition id
- **THEN** the response is 422

### Requirement: Consent version management

An Administrator SHALL set the privacy statement and terms versions and their public URLs per edition; the registration form SHALL link to those texts and new registrations SHALL store the versions in force.

#### Scenario: New terms version

- **WHEN** the terms version changes from `2027-1` to `2027-2`
- **THEN** new registrations store `2027-2` and existing registrations keep `2027-1`
