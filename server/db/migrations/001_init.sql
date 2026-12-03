-- CHN 德州扑克 · 中小规模 schema

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE IF NOT EXISTS users (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username        CITEXT NOT NULL UNIQUE,
  password_hash   TEXT NOT NULL,
  display_name    TEXT NOT NULL,
  role            TEXT NOT NULL DEFAULT 'user'
                    CHECK (role IN ('user', 'admin')),
  status          TEXT NOT NULL DEFAULT 'active'
                    CHECK (status IN ('active', 'disabled')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at   TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS invite_codes (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code            TEXT NOT NULL UNIQUE,
  created_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  max_uses        INT NOT NULL DEFAULT 1 CHECK (max_uses >= 0),
  used_count      INT NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  note            TEXT NOT NULL DEFAULT '',
  expires_at      TIMESTAMPTZ,
  revoked_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS invite_codes_active_idx
  ON invite_codes (created_at DESC)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS invite_redemptions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invite_id       UUID NOT NULL REFERENCES invite_codes(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redeemed_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (invite_id, user_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash      TEXT NOT NULL UNIQUE,
  expires_at      TIMESTAMPTZ NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  ip              TEXT,
  user_agent      TEXT
);

CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);
CREATE INDEX IF NOT EXISTS sessions_expires_idx ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS rooms (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code            CHAR(6) NOT NULL UNIQUE,
  host_user_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  mode            TEXT NOT NULL DEFAULT 'human'
                    CHECK (mode IN ('bots', 'human')),
  status          TEXT NOT NULL DEFAULT 'open'
                    CHECK (status IN ('open', 'live', 'closed')),
  title           TEXT NOT NULL DEFAULT '',
  config          JSONB NOT NULL DEFAULT '{}'::jsonb,
  seat_count      INT NOT NULL DEFAULT 0,
  player_count    INT NOT NULL DEFAULT 0,
  human_count     INT NOT NULL DEFAULT 0,
  meta            JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at       TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS rooms_status_idx ON rooms (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS rooms_host_idx ON rooms (host_user_id);
CREATE INDEX IF NOT EXISTS rooms_mode_idx ON rooms (mode, status);

CREATE TABLE IF NOT EXISTS hand_records (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id         UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  room_code       CHAR(6) NOT NULL,
  hand_no         INT NOT NULL,
  board           JSONB NOT NULL DEFAULT '[]'::jsonb,
  result          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hand_records_room_idx
  ON hand_records (room_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  action          TEXT NOT NULL,
  target_type     TEXT,
  target_id       TEXT,
  detail          JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip              TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_actor_idx ON audit_logs (actor_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS schema_migrations (
  id              TEXT PRIMARY KEY,
  applied_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
