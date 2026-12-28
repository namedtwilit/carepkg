CREATE TABLE sent (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  package_id TEXT,
  box TEXT NOT NULL,
  opened INTEGER NOT NULL DEFAULT 0,
  direct INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL
);

CREATE INDEX sent_user ON sent(user_id, created);
CREATE INDEX sent_package ON sent(package_id);

ALTER TABLE users ADD COLUMN receipts INTEGER NOT NULL DEFAULT 1;
