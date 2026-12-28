CREATE TABLE blocks (
  user_id TEXT NOT NULL REFERENCES users(id),
  blocked TEXT NOT NULL REFERENCES users(id),
  created INTEGER NOT NULL,
  PRIMARY KEY (user_id, blocked)
);

CREATE TABLE trusts (
  user_id TEXT NOT NULL REFERENCES users(id),
  trusted TEXT NOT NULL REFERENCES users(id),
  created INTEGER NOT NULL,
  PRIMARY KEY (user_id, trusted)
);

CREATE TABLE send_log (
  user_id TEXT NOT NULL,
  target TEXT NOT NULL,
  kind TEXT NOT NULL,
  at INTEGER NOT NULL
);

CREATE INDEX send_log_user ON send_log(user_id, at);

CREATE TABLE code_log (
  email_hash TEXT NOT NULL,
  at INTEGER NOT NULL
);

CREATE INDEX code_log_email ON code_log(email_hash, at);

ALTER TABLE users ADD COLUMN safe_mode INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN verified INTEGER NOT NULL DEFAULT 0;
