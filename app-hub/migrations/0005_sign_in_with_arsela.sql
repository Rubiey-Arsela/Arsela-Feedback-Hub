-- "Sign in with Arsela": the App Hub acts as an OpenID Connect provider for the listed apps.
-- One sign-in client per app. A client with no secret is a browser app (PKCE only).
CREATE TABLE hub_oauth_clients (
  client_id TEXT PRIMARY KEY,
  app_id INTEGER NOT NULL UNIQUE REFERENCES hub_apps (id) ON DELETE CASCADE,
  redirect_uris TEXT NOT NULL DEFAULT '[]',
  post_logout_redirect_uris TEXT NOT NULL DEFAULT '[]',
  secret_hash TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

-- Authorisation codes: single use, one minute.
CREATE TABLE hub_oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  redirect_uri TEXT NOT NULL,
  nonce TEXT NOT NULL DEFAULT '',
  code_challenge TEXT NOT NULL,
  auth_time INTEGER NOT NULL,
  expires_at TEXT NOT NULL
);

-- Access tokens for the userinfo endpoint: one hour.
CREATE TABLE hub_oauth_tokens (
  token_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX hub_oauth_tokens_expiry ON hub_oauth_tokens (expires_at);
CREATE INDEX hub_oauth_codes_expiry ON hub_oauth_codes (expires_at);
