## ADDED Requirements

### Requirement: Past editions stay public

The bracket and results of completed editions SHALL stay publicly viewable at `/toernooi?editie=<slug>`, and the page SHALL list the available past editions. After anonymisation the page SHALL show player numbers instead of names.

#### Scenario: View last year's results

- **GIVEN** 2027 is the active edition
- **WHEN** a visitor opens `/toernooi?editie=2026`
- **THEN** the 2026 bracket and results are shown without any refresh polling

#### Scenario: Draft edition

- **WHEN** a visitor requests an edition that is still in draft
- **THEN** the response is 404

#### Scenario: No personal data in the archive

- **WHEN** an anonymous visitor fetches a past edition
- **THEN** the payload contains no email addresses, phone numbers, dates of birth or KNLTB numbers
