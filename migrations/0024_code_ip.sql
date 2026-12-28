ALTER TABLE code_log ADD COLUMN ip_hash TEXT;

CREATE INDEX code_log_ip ON code_log(ip_hash, at);
