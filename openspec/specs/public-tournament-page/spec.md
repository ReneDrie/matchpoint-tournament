# public-tournament-page Specification

## Purpose

Gives players and spectators a public, mobile-friendly page with the published bracket, programme, results and sponsors.

## Requirements

### Requirement: Public bracket and results

`/toernooi` SHALL show the published knockout bracket per round with player numbers, names and winners, and SHALL show no matches before the draw is published.

#### Scenario: Draw not yet published

- **WHEN** the draw is in draft
- **THEN** the page shows that the draw is not yet published and no matches

### Requirement: Public programme

The page SHALL list matches, breaks and custom items chronologically with court and time.

#### Scenario: Prize ceremony planned

- **WHEN** a ceremony item is planned at 17:00
- **THEN** it appears in the programme at 17:00

### Requirement: Visible sponsors

The page SHALL show public sponsors with tier, logo and optional website link.

#### Scenario: Inactive sponsor

- **WHEN** a sponsor is deactivated
- **THEN** it no longer appears on the page

### Requirement: No personal data on public page

The public page payload SHALL NOT contain email addresses, phone numbers, dates of birth or KNLTB numbers.

#### Scenario: Inspect payload

- **WHEN** an anonymous visitor fetches `/api/public/tournament-page`
- **THEN** none of those fields are present

### Requirement: Auto-refresh with offline notice

The page SHALL refresh about every 10 seconds while visible, never overlapping requests, backing off with jitter after errors and slowing down while hidden. It SHALL show the time of the last successful update. It SHALL show an offline notice while keeping the last loaded data, also after a reload without network.

#### Scenario: Refresh fails

- **WHEN** the API is unreachable
- **THEN** an offline banner and the last update time are shown above the last loaded data

#### Scenario: Nothing changed

- **WHEN** the client polls with the ETag of its current data and nothing changed
- **THEN** the API responds 304 without a body

### Requirement: Consistent public edition

All public feeds SHALL select the same edition using one rule: the edition marked active, or until editions exist, the most recent edition with status registration or live.

#### Scenario: Two editions present

- **GIVEN** a completed 2026 edition and a live 2027 edition
- **WHEN** `/toernooi` and `/presentatie` load
- **THEN** both show the 2027 edition
