-- Per-application developer who is assigned automatically when a ticket is logged.
ALTER TABLE applications ADD COLUMN default_developer_id INTEGER REFERENCES users(id);
