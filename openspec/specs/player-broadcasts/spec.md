# player-broadcasts Specification

## Purpose

Lets Administrators send manual emails to participants and review what was sent.

## Requirements

### Requirement: Manual broadcast

An Administrator SHALL send an email (subject ≤ 255, body ≤ 10000 characters, placeholders `{naam}` and `{toernooi}`) to confirmed, checked-in, all or selected participants, with at most 300 recipients and HTML-escaped body text.

#### Scenario: Too many recipients

- **WHEN** a broadcast targets more than 300 recipients
- **THEN** the response is 422

### Requirement: Preview and history

The broadcast screen SHALL show a preview before sending and a history of sent messages with status.

#### Scenario: After sending

- **WHEN** a broadcast is sent
- **THEN** each recipient's message appears in the history with its delivery status
