-- email-delivery-queue: every email is a durable job that bin/send-mail.php delivers, and a
-- broadcast is a campaign with one job per recipient. Mirrored in schema.sql.

-- A message whose job was dropped before sending (its link was replaced or is no longer valid).
ALTER TABLE email_messages
  MODIFY status ENUM('queued','sent','delivered','bounced','failed','cancelled') NOT NULL DEFAULT 'queued';

CREATE TABLE email_campaigns (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  tournament_id BIGINT UNSIGNED NOT NULL,
  created_by BIGINT UNSIGNED NULL,
  subject VARCHAR(255) NOT NULL,
  body TEXT NOT NULL,
  recipient_count INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT campaign_tournament_fk FOREIGN KEY (tournament_id) REFERENCES tournaments(id) ON DELETE CASCADE,
  CONSTRAINT campaign_user_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX campaign_tournament_idx (tournament_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- payload_json holds ids only: links with tokens are built by the worker when it sends.
CREATE TABLE email_jobs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email_message_id BIGINT UNSIGNED NOT NULL,
  type VARCHAR(40) NOT NULL,
  recipient VARCHAR(190) NOT NULL,
  campaign_id BIGINT UNSIGNED NULL,
  dedupe_key VARCHAR(120) NULL,
  payload_json JSON NOT NULL,
  status ENUM('queued','sending','sent','failed','cancelled') NOT NULL DEFAULT 'queued',
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  claimed_until DATETIME NULL,
  sending_started_at DATETIME NULL,
  last_error VARCHAR(255) NULL,
  provider_message_id VARCHAR(190) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT email_job_message_fk FOREIGN KEY (email_message_id) REFERENCES email_messages(id) ON DELETE CASCADE,
  CONSTRAINT email_job_campaign_fk FOREIGN KEY (campaign_id) REFERENCES email_campaigns(id) ON DELETE CASCADE,
  UNIQUE KEY email_job_campaign_recipient_unique (campaign_id, recipient),
  UNIQUE KEY email_job_dedupe_unique (dedupe_key),
  INDEX email_job_due_idx (status, next_attempt_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
