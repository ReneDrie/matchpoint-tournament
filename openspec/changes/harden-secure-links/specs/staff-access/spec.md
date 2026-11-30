## ADDED Requirements

### Requirement: Invitation email states the role

The staff invitation email SHALL name the role being granted (Administrator or Host).

#### Scenario: Administrator invited

- **WHEN** an Administrator invites another Administrator
- **THEN** the email says it is an Administrator account

### Requirement: Invite either role from the staff screen

The staff screen SHALL let an Administrator choose whether an invitation is for an Administrator or a Host.

#### Scenario: Invite an Administrator

- **WHEN** an Administrator picks the Administrator role and sends the invitation
- **THEN** the accepted account is an Administrator

#### Scenario: Host sends an invitation

- **WHEN** a Host calls the invitation endpoint
- **THEN** the response is 403
