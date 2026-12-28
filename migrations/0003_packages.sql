CREATE TABLE packages (
  id TEXT PRIMARY KEY,
  from_user TEXT NOT NULL REFERENCES users(id),
  to_user TEXT NOT NULL REFERENCES users(id),
  body_box TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting',
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL
);

CREATE INDEX packages_to ON packages(to_user, created);
