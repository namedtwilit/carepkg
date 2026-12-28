CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email_hash TEXT UNIQUE NOT NULL,
  created INTEGER NOT NULL
);

CREATE TABLE codes (
  email_hash TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires INTEGER NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires INTEGER NOT NULL
);
