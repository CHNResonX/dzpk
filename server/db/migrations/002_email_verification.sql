ALTER TABLE users
  ADD COLUMN IF NOT EXISTS email CITEXT UNIQUE;

CREATE TABLE IF NOT EXISTS email_verifications (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email           CITEXT NOT NULL,
  purpose         TEXT NOT NULL DEFAULT 'register'
                    CHECK (purpose IN ('register')),
  code_hash       TEXT NOT NULL,
  expires_at      TIMESTAMPTZ NOT NULL,
  consumed_at     TIMESTAMPTZ,
  attempts        INT NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  ip              TEXT
);

CREATE INDEX IF NOT EXISTS email_verifications_lookup_idx
  ON email_verifications (email, purpose, created_at DESC);
