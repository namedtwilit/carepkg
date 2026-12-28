CREATE TABLE reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter TEXT NOT NULL,
  sender TEXT NOT NULL,
  package_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  body_box TEXT NOT NULL,
  created INTEGER NOT NULL,
  seen INTEGER NOT NULL DEFAULT 0,
  ncmec INTEGER NOT NULL DEFAULT 0,
  msg_id TEXT
);

CREATE INDEX reports_seen ON reports(seen);
