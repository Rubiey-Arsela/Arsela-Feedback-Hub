-- Demo apps show a "Demo" badge on their card (owner request: MMC Daily Brief is a demo for presentations).
ALTER TABLE hub_apps ADD COLUMN demo INTEGER NOT NULL DEFAULT 0;
UPDATE hub_apps SET demo = 1 WHERE name = 'MMC Daily Brief';
