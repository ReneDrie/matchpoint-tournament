# service-health Specification

## Purpose

Lets hosting checks and staff confirm that the API and its database are reachable.

## Requirements

### Requirement: Health endpoint

`GET /api/health` SHALL, without authentication, respond 200 with `{"status":"ok"}` when the database answers, and 500 with a generic error when it does not.

#### Scenario: Database down

- **WHEN** the database is unreachable
- **THEN** the response is 500 without connection details
