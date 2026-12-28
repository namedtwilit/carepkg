ALTER TABLE users ADD COLUMN username TEXT;
ALTER TABLE users ADD COLUMN username_key TEXT;
ALTER TABLE users ADD COLUMN id_hash TEXT;
ALTER TABLE users ADD COLUMN id_box TEXT;

CREATE UNIQUE INDEX users_username ON users(username_key);
CREATE UNIQUE INDEX users_id_hash ON users(id_hash);
