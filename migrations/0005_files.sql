DELETE FROM packages;

CREATE TABLE files (
  id TEXT PRIMARY KEY,
  package_id TEXT NOT NULL REFERENCES packages(id),
  idx INTEGER NOT NULL,
  size INTEGER NOT NULL,
  parts INTEGER NOT NULL,
  upload_id TEXT,
  done INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX files_package ON files(package_id);
