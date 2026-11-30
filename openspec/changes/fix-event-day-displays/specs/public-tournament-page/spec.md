## MODIFIED Requirements

### Requirement: Auto-refresh with offline notice

The page SHALL refresh about every 10 seconds while visible, never overlapping requests, backing off with jitter after errors and slowing down while hidden. It SHALL show the time of the last successful update. It SHALL show an offline notice while keeping the last loaded data, also after a reload without network.

#### Scenario: Refresh fails

- **WHEN** the API is unreachable
- **THEN** an offline banner and the last update time are shown above the last loaded data

#### Scenario: Nothing changed

- **WHEN** the client polls with the ETag of its current data and nothing changed
- **THEN** the API responds 304 without a body

## ADDED Requirements

### Requirement: Consistent public edition

All public feeds SHALL select the same edition using one rule: the edition marked active, or until editions exist, the most recent edition with status registration or live.

#### Scenario: Two editions present

- **GIVEN** a completed 2026 edition and a live 2027 edition
- **WHEN** `/toernooi` and `/presentatie` load
- **THEN** both show the 2027 edition
