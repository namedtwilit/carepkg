ALTER TABLE users ADD COLUMN pub_key TEXT;
ALTER TABLE users ADD COLUMN locked_key TEXT;

DELETE FROM packages;
