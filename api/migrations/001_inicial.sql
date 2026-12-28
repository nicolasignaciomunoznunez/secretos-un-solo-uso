-- Un secreto pendiente siempre tiene contenido y uno cerrado nunca: lo garantiza la base.
CREATE TABLE secrets (
  id               BINARY(16) NOT NULL PRIMARY KEY,
  access_hash      BINARY(32) NOT NULL,
  receipt_hash     BINARY(32) NOT NULL,
  ciphertext       MEDIUMBLOB NULL,
  ciphertext_bytes INT UNSIGNED NOT NULL,
  has_passphrase   BOOLEAN NOT NULL,
  failed_attempts  TINYINT UNSIGNED NOT NULL DEFAULT 0,
  state            ENUM('pending', 'opened', 'expired', 'locked', 'revoked') NOT NULL DEFAULT 'pending',
  created_at       DATETIME(3) NOT NULL,
  expires_at       DATETIME(3) NOT NULL,
  closed_at        DATETIME(3) NULL,
  UNIQUE KEY uq_secrets_receipt (receipt_hash),
  KEY ix_secrets_expiry (state, expires_at, ciphertext_bytes),
  KEY ix_secrets_closed (closed_at),
  CONSTRAINT ck_secrets_content CHECK ((state = 'pending') = (ciphertext IS NOT NULL)),
  CONSTRAINT ck_secrets_closed CHECK ((state = 'pending') = (closed_at IS NULL))
);
