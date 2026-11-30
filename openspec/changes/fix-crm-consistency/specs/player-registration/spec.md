## MODIFIED Requirements

### Requirement: Playing-strength qualification

The system SHALL require either a KNLTB number, or both a singles and a doubles strength, or an explicit declaration of no tennis association membership. The declaration SHALL be stored and SHALL satisfy this rule in every later edit by the player or staff.

#### Scenario: Only singles strength given

- **WHEN** a registration has a singles strength, no doubles strength, no KNLTB number and no membership declaration
- **THEN** the response is 422

#### Scenario: Staff edit of a non-member

- **GIVEN** a player registered with the no-membership declaration
- **WHEN** an Administrator changes their phone number
- **THEN** the change is saved without requiring a KNLTB number or strengths
