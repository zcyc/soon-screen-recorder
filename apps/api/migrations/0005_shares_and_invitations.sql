-- Removing subtitles is intentional; existing video objects remain untouched.
ALTER TABLE videos DROP COLUMN subtitle_file_id;

CREATE TABLE share_links (
  id TEXT PRIMARY KEY NOT NULL,
  video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  starts_at INTEGER,
  expires_at INTEGER,
  max_opens INTEGER CHECK (max_opens > 0),
  opens INTEGER NOT NULL DEFAULT 0,
  revoked_at INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX share_links_video ON share_links(video_id);
CREATE TABLE share_grants (
  token_hash TEXT PRIMARY KEY NOT NULL,
  share_id TEXT NOT NULL REFERENCES share_links(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX share_grants_expiry ON share_grants(expires_at);
CREATE TABLE recording_invitations (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  used_at INTEGER,
  video_id TEXT,
  submitted_file_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX recording_invitations_user ON recording_invitations(user_id, created_at DESC);
