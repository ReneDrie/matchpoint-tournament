## ADDED Requirements

### Requirement: Resumable broadcast campaigns

A broadcast SHALL be stored as a campaign with one unique job per recipient before any email is sent, so that a crash or timeout never sends twice and never loses the record. The screen SHALL show queued, sent and failed counts.

#### Scenario: Worker interrupted

- **WHEN** the worker stops after 120 of 300 recipients
- **THEN** the next run sends the remaining 180 and nobody receives the email twice

#### Scenario: Audit before sending

- **WHEN** a broadcast is submitted
- **THEN** the audit entry exists before the first email is sent
