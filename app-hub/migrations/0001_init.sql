-- Arsela App Hub: directory schema (HUB_DB). Staff accounts live in the Feedback Hub database (IDENTITY_DB).
CREATE TABLE hub_apps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  -- 'custom': launch_url below. 'feedback_hub': the FEEDBACK_HUB_URL setting, so it always matches the feedback button.
  link_source TEXT NOT NULL DEFAULT 'custom' CHECK (link_source IN ('custom','feedback_hub')),
  launch_url TEXT NOT NULL DEFAULT '',
  -- Shown instead of "Open app" while there is no launch URL, e.g. "Link to be confirmed".
  pending_note TEXT NOT NULL DEFAULT '',
  -- Built-in icon key (public/icons or brand); an uploaded logo (hub_logos) takes precedence.
  icon TEXT NOT NULL DEFAULT '',
  logo_version TEXT,
  featured INTEGER NOT NULL DEFAULT 0,
  visible INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_hub_apps_order ON hub_apps(sort_order, id);

-- Optional install choices. Only rows with verified = 1 are ever shown to staff.
CREATE TABLE hub_install_options (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id INTEGER NOT NULL REFERENCES hub_apps(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('ios','android','windows','macos','web')),
  url TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  verified INTEGER NOT NULL DEFAULT 0,
  UNIQUE (app_id, platform)
);

CREATE TABLE hub_logos (
  app_id INTEGER PRIMARY KEY REFERENCES hub_apps(id) ON DELETE CASCADE,
  content_type TEXT NOT NULL,
  bytes BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- App Hub sessions. user_id refers to the Feedback Hub users table (IDENTITY_DB).
CREATE TABLE hub_sessions (
  id_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  -- Fingerprint of the password hash at sign-in: a password change in Feedback Hub ends App Hub sessions.
  cred_tag TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_hub_sessions_user ON hub_sessions(user_id);

CREATE TABLE hub_auth_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL DEFAULT '',
  outcome TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_hub_auth_events ON hub_auth_events(created_at);

CREATE TABLE hub_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_email TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
