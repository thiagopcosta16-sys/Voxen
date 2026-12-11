CREATE TABLE IF NOT EXISTS user_reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id TEXT,
  community_id TEXT,
  channel_id TEXT,
  reason TEXT NOT NULL CHECK (reason IN ('abuse','spam','bullying','threats','harassment','other')),
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewed','dismissed','actioned')),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS user_reports_status_time ON user_reports(status, created_at);
CREATE INDEX IF NOT EXISTS user_reports_reporter_time ON user_reports(reporter_id, created_at);
