## ADDED Requirements

### Requirement: Enumeration-safe link request

`POST /api/players/access-link` SHALL always respond 202 with an identical body, SHALL only issue a link for a `confirmed` or `payment_pending` registration in the active edition (preferring `confirmed`), and SHALL never return 5xx because of the email being known.

#### Scenario: Known email

- **WHEN** a registered player requests a link
- **THEN** the response is 202 `{sent:true}`, a 30-minute link is emailed and the message is logged

#### Scenario: Unknown email

- **WHEN** an unregistered email requests a link
- **THEN** the response is 202 `{sent:true}` with the same body and no email is sent

#### Scenario: Duplicate stale registration

- **GIVEN** an email has an old abandoned `payment_pending` row and a newer `confirmed` row
- **WHEN** a link is requested
- **THEN** the link opens the confirmed registration
