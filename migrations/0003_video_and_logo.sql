-- Short video clips approved by the product owner (17 Dec 2026); new Feedback Hub logo.
INSERT OR IGNORE INTO settings (key, value) VALUES ('max_video_bytes', '52428800');
UPDATE settings SET value = 'true' WHERE key = 'video_enabled';
UPDATE settings SET value = '/brand/feedback-hub-logo.png' WHERE key = 'logo_light_url' AND value = '/brand/arsela-logo-navy.png';
UPDATE settings SET value = '/brand/feedback-hub-icon.png' WHERE key = 'favicon_url' AND value = '/brand/favicon.png';
