# Design: mollie-refunds

## Context

`PaymentGateway` wraps the Mollie PHP client and also has a fake provider for tests. The `payments` table already has a `refunded_at` column that nothing uses yet.

## Goals / Non-Goals

**Goals:**

- Refunds issued from the CRM.
- Refund status kept in sync with Mollie.

**Non-Goals:**

- Chargeback handling.

## Decisions

- **New `refunds` table.** Columns: id, payment_id, provider_refund_id, amount_cents, reason, status, created_by, created_at.
- **Tracking.** The same webhook URL handles refund updates by re-fetching the payment with its refunds. The job in `scheduled-maintenance` polls refunds that are still pending.
- **Fake provider.** Extend it with refund support, enabled only when `APP_ENV=testing`.

## Risks / Trade-offs

- [Mollie may refuse the refund, for example because the account balance is too low] → Show the provider error and leave the player status unchanged.
