-- Interim password sign-in (requested by the product owner, 17 Dec 2026).
-- Everyone starts with the initial password held as the INITIAL_PASSWORD Worker secret (never in source
-- control) and must choose their own at first sign-in. Only PBKDF2 hashes are stored.
ALTER TABLE users ADD COLUMN password_hash TEXT;
ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;
