## ADDED Requirements

### Requirement: Concurrent waitlist joins

Simultaneous waitlist joins SHALL each receive a distinct position and SHALL never fail with a server error.

#### Scenario: Two joins at once

- **WHEN** two different emails join the waitlist at the same moment
- **THEN** both are accepted with consecutive positions
