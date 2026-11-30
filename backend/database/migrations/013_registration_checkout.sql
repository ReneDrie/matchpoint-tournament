-- expired: an abandoned checkout whose reservation lapsed.
-- refund_required: paid after the seat was released while the edition was full.
ALTER TABLE players
  MODIFY registration_status ENUM('payment_pending','confirmed','cancelled','refunded','expired','refund_required') NOT NULL DEFAULT 'payment_pending';

-- A payment row is created before Mollie is called ('creating'), so it has no provider id yet.
ALTER TABLE payments
  MODIFY provider_payment_id VARCHAR(100) NULL,
  ADD COLUMN idempotency_key CHAR(36) NULL AFTER provider_payment_id,
  ADD COLUMN checkout_url VARCHAR(500) NULL AFTER idempotency_key,
  ADD COLUMN last_checked_at DATETIME NULL AFTER refunded_at,
  ADD UNIQUE KEY payments_idempotency_unique (idempotency_key);

-- Older open duplicates would block the unique key below: the newest active registration wins.
UPDATE players older
JOIN players newer
  ON newer.tournament_id = older.tournament_id
 AND newer.email = older.email
 AND newer.id > older.id
 AND newer.registration_status IN ('payment_pending','confirmed')
SET older.registration_status = 'expired', older.payment_reservation_expires_at = NULL
WHERE older.registration_status = 'payment_pending';

-- At most one pending or confirmed registration per email per edition. tournament_id stays out of
-- the generated column (MySQL forbids that with the cascading foreign key) and sits in the key instead. Two confirmed rows for one
-- email cannot be fixed automatically: this statement then fails and lists the duplicate key, and
-- an Administrator must cancel one of them first.
ALTER TABLE players
  ADD COLUMN active_email VARCHAR(190)
    GENERATED ALWAYS AS (IF(registration_status IN ('payment_pending','confirmed'), email, NULL)) STORED
    AFTER anonymized_at,
  ADD UNIQUE KEY players_active_email_unique (tournament_id, active_email);
