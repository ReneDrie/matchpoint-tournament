# Proposal: mollie-refunds

## Why

Refunds and cancellations are currently only labels. Marking a player `refunded` triggers no Mollie refund, writes nothing to `payments.refunded_at` and sends no email. Staff have to refund manually in the Mollie dashboard, and the two systems drift apart.

The status doc already lists this as 🟡. It becomes more urgent with `harden-registration-checkout`, which introduces `refund_required` for late payments.

## What Changes

- Administrators can refund a paid registration from the CRM, as a full or partial amount, with a reason.
- The system creates the refund through the Mollie Refunds API and tracks the refund status through the webhook.
- The player becomes `refunded` once Mollie accepts the refund, and is emailed.
- Cancelling without a refund stays possible, as an explicit choice.
- Out of scope: the final legal refund wording. That depends on production input #1. A placeholder text is configurable.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `registration-payments`: adds refunds through Mollie with status tracking.
- `player-crm`: adds the refund action, and replaces the free-form `refunded` status setting with it.

## Impact

- New payment routes in `backend/public/index.php`.
- `backend/src/PaymentGateway.php`.
- Migration (next free number) adding the `refunds` table.
- CRM UI.
- An email template.
- Tests with the fake provider.
