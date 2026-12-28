ALTER TABLE users ADD COLUMN findable INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS users_username_key ON users(username_key);
