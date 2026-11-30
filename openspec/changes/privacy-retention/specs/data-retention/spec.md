## Purpose

Ensures personal data collected for a tournament is anonymised or deleted once the configured retention period after the event has passed, while public historical results remain.

## ADDED Requirements

### Requirement: Anonymise participants after retention period

Once the edition's retention days (default 90) have passed after its start date, the system SHALL anonymise every participant of that edition. Email, phone, date of birth, KNLTB number, strengths and Spotify data SHALL be removed. The player number and match results SHALL be kept, and the public name SHALL become "Speler <nummer>".

#### Scenario: 91 days after the event

- **WHEN** the retention job runs 91 days after an edition started
- **THEN** none of that edition's participants have email, phone or date of birth, and the public bracket still shows their numbers and results

#### Scenario: 89 days after the event

- **WHEN** the job runs 89 days after the edition started
- **THEN** no participant data is changed

### Requirement: Anonymise related records

For the same edition, the retention job SHALL anonymise waitlist entries, the email log's recipient addresses, staff invitation emails and IP addresses and email addresses in audit payloads.

#### Scenario: Waitlist after retention

- **WHEN** the retention job has run for an edition
- **THEN** its waitlist entries contain no names or emails

### Requirement: Purge expired credentials

The system SHALL delete expired or used player tokens, staff sessions, password resets, invitations and rate-limit records older than 7 days, at least daily.

#### Scenario: Old session

- **WHEN** the cleanup runs
- **THEN** sessions that expired more than 7 days ago no longer exist

### Requirement: Auditable and safe runs

Each run SHALL record an audit entry with counts only, SHALL support a dry run that reports counts without changing data, and SHALL be idempotent.

#### Scenario: Dry run

- **WHEN** the job runs with `--dry-run`
- **THEN** it prints the counts it would change and no data changes

### Requirement: Rolling audit IP retention

IP addresses in audit entries SHALL be removed 90 days after the entry was written, independent of any edition.

#### Scenario: Old login entry

- **WHEN** the job runs and a login audit entry is 91 days old
- **THEN** the entry remains but its IP address is empty
