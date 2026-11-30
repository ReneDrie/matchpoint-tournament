## ADDED Requirements

### Requirement: No secrets in the message log

The message log SHALL NOT store raw tokens or URLs containing tokens (manage links, staff invitation links, password reset links, waitlist invitations, payment status links); it SHALL store only non-secret identifiers such as player, invitation or waitlist ids.

#### Scenario: Staff invitation logged

- **WHEN** a staff invitation email is sent
- **THEN** the logged metadata contains the invitation id but no token or accept URL

### Requirement: Every message type is storable

Every message type the system sends SHALL be accepted by the message log, so that logging can never fail a user-facing flow.

#### Scenario: New message type added

- **WHEN** the automated schema check runs
- **THEN** every message type used in code exists in the message log schema
