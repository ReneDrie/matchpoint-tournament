## ADDED Requirements

### Requirement: Entries carry their edition

Every audit entry about edition data, including check-in and check-out, SHALL store the edition so that filtering by edition shows it.

#### Scenario: Check-in entry

- **WHEN** a Host checks a participant in
- **THEN** the audit entry is found when filtering on that edition
