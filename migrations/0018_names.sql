ALTER TABLE packages ADD COLUMN from_name TEXT;

CREATE TABLE name_changes (
  user_id TEXT NOT NULL REFERENCES users(id),
  at INTEGER NOT NULL
);

CREATE INDEX name_changes_user ON name_changes(user_id, at);

CREATE TABLE old_names (
  name_key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  until INTEGER NOT NULL
);
