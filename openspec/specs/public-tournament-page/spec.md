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

The page SHALL refresh every 10 seconds and show an offline notice while keeping the last loaded data when a refresh fails.

#### Scenario: Refresh fails

- **WHEN** the API is unreachable
- **THEN** an offline banner is shown above the last loaded data
