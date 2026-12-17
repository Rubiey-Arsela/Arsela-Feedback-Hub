-- Arsela Feedback Hub: core schema
PRAGMA foreign_keys = ON;

CREATE TABLE companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL DEFAULT '',
  home_company_id INTEGER REFERENCES companies(id),
  is_admin INTEGER NOT NULL DEFAULT 0,
  -- invited: may sign in once identity is verified; active: verified and bound; deactivated: blocked
  status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','active','deactivated')),
  idp_issuer TEXT,
  idp_subject TEXT,
  verified_at TEXT,
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (idp_issuer, idp_subject)
);

CREATE TABLE applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  reference_url TEXT NOT NULL DEFAULT '',
  primary_owner_id INTEGER REFERENCES users(id),
  secondary_owner_id INTEGER REFERENCES users(id),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (primary_owner_id IS NULL OR secondary_owner_id IS NULL OR primary_owner_id <> secondary_owner_id)
);

-- Which applications each company uses
CREATE TABLE company_applications (
  company_id INTEGER NOT NULL REFERENCES companies(id),
  application_id INTEGER NOT NULL REFERENCES applications(id),
  active INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, application_id)
);

-- Non-admin access: one row per (user, company, application, role)
CREATE TABLE access_grants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  company_id INTEGER NOT NULL REFERENCES companies(id),
  application_id INTEGER NOT NULL REFERENCES applications(id),
  role TEXT NOT NULL CHECK (role IN ('reporter','developer','tester','coordinator','viewer')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, company_id, application_id, role)
);
CREATE INDEX idx_grants_user ON access_grants(user_id);

CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE auth_requests (
  state TEXT PRIMARY KEY,
  nonce TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  return_to TEXT NOT NULL DEFAULT '/',
  created_at TEXT NOT NULL
);

CREATE TABLE auth_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT,
  outcome TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_auth_events_ip ON auth_events(ip, created_at);

CREATE TABLE issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref TEXT NOT NULL UNIQUE,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  application_id INTEGER NOT NULL REFERENCES applications(id),
  type TEXT NOT NULL CHECK (type IN ('bug','feature')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  area TEXT NOT NULL DEFAULT '',
  steps TEXT NOT NULL DEFAULT '',
  expected TEXT NOT NULL DEFAULT '',
  actual TEXT NOT NULL DEFAULT '',
  environment TEXT NOT NULL DEFAULT '',
  benefit TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','needs_testing','testing_complete','closed')),
  priority TEXT CHECK (priority IS NULL OR priority IN ('low','medium','high','critical')),
  triage_owner_id INTEGER REFERENCES users(id),
  assignee_id INTEGER REFERENCES users(id),
  tester_id INTEGER REFERENCES users(id),
  target_date TEXT,
  submitted_by_id INTEGER NOT NULL REFERENCES users(id),
  raised_by_name TEXT NOT NULL DEFAULT '',
  raised_by_email TEXT NOT NULL DEFAULT '',
  raised_by_user_id INTEGER REFERENCES users(id),
  intake_channel TEXT NOT NULL DEFAULT 'direct' CHECK (intake_channel IN ('direct','email','whatsapp','teams','phone','in_person','other')),
  close_reason TEXT CHECK (close_reason IS NULL OR close_reason IN ('verified','duplicate','deferred','declined','cannot_reproduce')),
  close_note TEXT NOT NULL DEFAULT '',
  duplicate_of_id INTEGER REFERENCES issues(id),
  closed_at TEXT,
  archived_at TEXT,
  archived_by_id INTEGER REFERENCES users(id),
  archive_reason TEXT NOT NULL DEFAULT '',
  github_repo TEXT,
  github_issue_number INTEGER,
  github_issue_url TEXT,
  github_create_state TEXT CHECK (github_create_state IS NULL OR github_create_state IN ('creating','done','unknown')),
  github_create_started_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_issues_scope ON issues(company_id, application_id);
CREATE INDEX idx_issues_status ON issues(status);
CREATE INDEX idx_issues_assignee ON issues(assignee_id);
CREATE INDEX idx_issues_tester ON issues(tester_id);
CREATE INDEX idx_issues_updated ON issues(updated_at);

CREATE TABLE issue_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES issues(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_comments_issue ON issue_comments(issue_id);

CREATE TABLE issue_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES issues(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  field TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_history_issue ON issue_history(issue_id);

-- "What changed and where to test it", recorded on submit for testing
CREATE TABLE test_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES issues(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  what_changed TEXT NOT NULL,
  where_to_test TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE test_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES issues(id),
  tester_id INTEGER NOT NULL REFERENCES users(id),
  recorded_by_id INTEGER NOT NULL REFERENCES users(id),
  result TEXT NOT NULL CHECK (result IN ('pass','fail')),
  notes TEXT NOT NULL,
  tested_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE closure_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES issues(id),
  closed_by_id INTEGER NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  duplicate_of_id INTEGER REFERENCES issues(id),
  closed_at TEXT NOT NULL,
  reopened_by_id INTEGER REFERENCES users(id),
  reopen_reason TEXT,
  reopened_at TEXT
);

CREATE TABLE attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES issues(id),
  uploaded_by_id INTEGER NOT NULL REFERENCES users(id),
  r2_key TEXT NOT NULL UNIQUE,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX idx_attachments_issue ON attachments(issue_id);

CREATE TABLE notification_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dedupe_key TEXT NOT NULL UNIQUE,
  issue_id INTEGER REFERENCES issues(id),
  event TEXT NOT NULL,
  recipient_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  body_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  provider_id TEXT,
  delivered_to TEXT,
  next_attempt_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  sent_at TEXT
);
CREATE INDEX idx_jobs_status ON notification_jobs(status, next_attempt_at);

CREATE TABLE app_github (
  application_id INTEGER PRIMARY KEY REFERENCES applications(id),
  repo_owner TEXT NOT NULL,
  repo_name TEXT NOT NULL,
  installation_id INTEGER,
  enabled INTEGER NOT NULL DEFAULT 1,
  connected_by_id INTEGER REFERENCES users(id),
  connected_at TEXT NOT NULL,
  last_test_at TEXT,
  last_test_ok INTEGER,
  last_test_message TEXT NOT NULL DEFAULT ''
);

CREATE TABLE issue_github_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES issues(id),
  repo TEXT NOT NULL,
  issue_number INTEGER NOT NULL,
  url TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('created','linked')),
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE admin_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
