## MODIFIED Requirements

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

## ADDED Requirements

### Requirement: Minimal participant data for Hosts

The participant list for Hosts SHALL contain name, player number, registration status, check-in state and phone number only. Email address, date of birth, KNLTB number and playing strengths SHALL only be returned to Administrators.

#### Scenario: Host loads participants

- **WHEN** a Host requests the participant list
- **THEN** no email address, date of birth or KNLTB number is in the response
