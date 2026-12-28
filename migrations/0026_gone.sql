ALTER TABLE users ADD COLUMN gone INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN gone_hash TEXT;

ALTER TABLE reports ADD COLUMN sender_hash TEXT;
UPDATE reports SET sender_hash = (SELECT email_hash FROM users WHERE users.id = reports.sender);

CREATE TABLE held (
  email_hash TEXT PRIMARY KEY,
  until INTEGER NOT NULL
);
