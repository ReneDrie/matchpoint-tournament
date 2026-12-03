# sponsors Specification

## Purpose

Manages sponsors, their packages and included player seats, and their visibility on public pages and the presentation.

## Requirements

### Requirement: Sponsor packages

An Administrator SHALL manage packages per edition (unique name, one-off cost in cents, included players 0–256) and SHALL NOT be able to delete a package in use.

#### Scenario: Delete used package

- **WHEN** an Administrator deletes a package assigned to a sponsor
- **THEN** the response is 409

### Requirement: Sponsor records

An Administrator SHALL manage sponsors with name, package, contact email and phone, website, active flag, public visibility and an optional per-sponsor player-limit override.

#### Scenario: Override package allowance

- **WHEN** a sponsor has override 6 on a 4-player package
- **THEN** 6 seats are available for that sponsor's players

### Requirement: Reserved sponsor seats

Unused player seats of active sponsors SHALL be held back from public capacity until the sponsor is deactivated or its allowance is lowered.

#### Scenario: Sponsor deactivated

- **WHEN** a sponsor with 3 unused seats is deactivated
- **THEN** public availability increases by 3

### Requirement: SVG logo upload

An Administrator SHALL be able to upload, replace and show a sponsor logo as SVG of at most 2 MB. The system SHALL parse the SVG and keep only allowlisted presentational elements and attributes. It SHALL reject with 422 files with DTDs, scripts, event handlers, `foreignObject`, or any external or `javascript:` reference (also when namespaced or entity-encoded). Uploaded files SHALL be served with `nosniff` and a sandboxing Content-Security-Policy.

#### Scenario: Logo with script tag

- **WHEN** an SVG containing `<script>` is uploaded
- **THEN** the response is 422

#### Scenario: Namespaced script

- **WHEN** an SVG containing `<svg:script xmlns:svg="http://www.w3.org/2000/svg">` is uploaded
- **THEN** the response is 422

#### Scenario: Entity-encoded javascript URL

- **WHEN** an SVG contains `href="javascript&#58;alert(1)"`
- **THEN** the response is 422

#### Scenario: Opening a logo directly

- **WHEN** a browser opens an uploaded logo URL
- **THEN** the response carries `X-Content-Type-Options: nosniff` and a CSP with `sandbox`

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
