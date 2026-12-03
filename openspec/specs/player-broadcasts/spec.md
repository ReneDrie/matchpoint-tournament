# player-broadcasts Specification

## Purpose

Lets Administrators send manual emails to participants and review what was sent.

## Requirements

### Requirement: Manual broadcast

An Administrator SHALL send an email (subject ≤ 255, body ≤ 10000 characters, placeholders `{naam}` and `{toernooi}`) to confirmed, checked-in, all or selected participants. A broadcast SHALL have at most 300 recipients and the body text SHALL be HTML-escaped. The server SHALL send to exactly the recipients shown in the preview. Selected participants SHALL belong to the edition and be `confirmed` or `payment_pending`. The response SHALL state the number of recipients.

#### Scenario: Too many recipients

- **WHEN** a broadcast targets more than 300 recipients
- **THEN** the response is 422

#### Scenario: Selection includes a cancelled player

- **WHEN** the selection contains a cancelled participant hidden by the current filter
- **THEN** that participant is not emailed and the confirmed count excludes them

### Requirement: Preview and history

The broadcast screen SHALL show a preview before sending and a history of sent messages with status.

#### Scenario: After sending

- **WHEN** a broadcast is sent
- **THEN** each recipient's message appears in the history with its delivery status
