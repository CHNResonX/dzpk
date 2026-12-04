-- Site visit / DAU metrics (anonymous visitor_id + optional logged-in user).
CREATE TABLE IF NOT EXISTS site_visits (
  id BIGSERIAL PRIMARY KEY,
  visitor_id TEXT NOT NULL,
  user_id UUID REFERENCES users (id) ON DELETE SET NULL,
  path TEXT,
  ip TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS site_visits_created_at_idx ON site_visits (created_at DESC);
CREATE INDEX IF NOT EXISTS site_visits_visitor_created_idx ON site_visits (visitor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS site_visits_user_created_idx ON site_visits (user_id, created_at DESC)
  WHERE user_id IS NOT NULL;
