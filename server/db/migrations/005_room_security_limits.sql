-- Safe, editable limits for room creation and WebSocket messages.
INSERT INTO app_settings (key, value)
VALUES
  ('max_guest_bots', '5'),
  ('max_open_rooms', '10'),
  ('max_ws_message_kb', '64'),
  ('daily_rebuy_cap', '500000')
ON CONFLICT (key) DO NOTHING;

CREATE INDEX IF NOT EXISTS audit_logs_registration_ip_created_idx
  ON audit_logs (ip, created_at DESC)
  WHERE action = 'user.register';

CREATE INDEX IF NOT EXISTS email_verifications_ip_created_idx
  ON email_verifications (ip, created_at DESC)
  WHERE ip IS NOT NULL;
