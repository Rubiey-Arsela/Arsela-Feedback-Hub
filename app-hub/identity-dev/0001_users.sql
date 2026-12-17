-- LOCAL DEVELOPMENT AND TESTS ONLY: the columns of the Arsela Feedback Hub "users" table that the App Hub reads.
-- In staging and production IDENTITY_DB is the real Feedback Hub database and this file is never applied.
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL DEFAULT '',
  is_admin INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','active','deactivated')),
  idp_issuer TEXT,
  idp_subject TEXT,
  password_hash TEXT,
  must_change_password INTEGER NOT NULL DEFAULT 0
);
