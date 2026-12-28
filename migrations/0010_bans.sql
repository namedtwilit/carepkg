CREATE TABLE bans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  email_hash TEXT NOT NULL,
  ip_hash TEXT,
  ip TEXT,
  username TEXT,
  kind TEXT NOT NULL,
  reason TEXT NOT NULL,
  report_id INTEGER,
  created INTEGER NOT NULL,
  email_until INTEGER NOT NULL,
  ip_until INTEGER NOT NULL,
  keep_until INTEGER NOT NULL
);

CREATE INDEX bans_user ON bans(user_id);
CREATE INDEX bans_email ON bans(email_hash);
CREATE INDEX bans_ip ON bans(ip_hash);
