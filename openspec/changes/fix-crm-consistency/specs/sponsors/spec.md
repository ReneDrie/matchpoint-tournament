## ADDED Requirements

### Requirement: Allowance not below assigned players

Lowering a package's included players or a sponsor's override below the number of confirmed players already assigned SHALL respond 409 naming the affected sponsors.

#### Scenario: Lower package allowance

- **GIVEN** sponsor S on package P has 4 confirmed players
- **WHEN** P's included players is set to 2
- **THEN** the response is 409 and names sponsor S

### Requirement: Valid sponsor website

A sponsor website SHALL be an `http` or `https` URL; anything else SHALL be rejected with 422.

#### Scenario: Script URL

- **WHEN** a website of `javascript:alert(1)` is saved
- **THEN** the response is 422

### Requirement: Remove a sponsor

An Administrator SHALL be able to delete a sponsor that has no linked players; deleting SHALL remove its logo file and its sponsor slides. A sponsor with linked players SHALL only be deactivated.

#### Scenario: Sponsor with players

- **WHEN** an Administrator deletes a sponsor that has linked players
- **THEN** the response is 409

### Requirement: Invoice amount per sponsor

A sponsor SHALL have an invoice amount in cents that defaults to its package cost and can be overridden per sponsor.

#### Scenario: Negotiated price

- **WHEN** a sponsor on a €500 package gets an override of €400
- **THEN** the sponsor overview shows €400 for that sponsor and €500 stays the package price
