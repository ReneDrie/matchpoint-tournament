## ADDED Requirements

### Requirement: No credentials in audit entries

Failed-login audit entries SHALL only store the attempted identifier when it is a syntactically valid email address, and audit payloads SHALL never contain passwords or tokens.

#### Scenario: Password typed in email field

- **WHEN** a login fails with `Hunter2!secret` in the email field
- **THEN** the audit entry stores no identifier
