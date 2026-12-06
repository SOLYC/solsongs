-- Tai khoan dang nhap bang ma 6 so gui qua email (thiet ke ref/solsongs-v3.2.html).
CREATE TABLE IF NOT EXISTS users (
  email TEXT PRIMARY KEY,           -- da chuan hoa: trim + lowercase
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER
);

-- Ma dang nhap dang cho (moi email 1 ma). Chi luu hash.
CREATE TABLE IF NOT EXISTS login_codes (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  sends_today INTEGER NOT NULL DEFAULT 1,
  day TEXT NOT NULL                 -- YYYY-MM-DD (UTC) de dem so lan gui trong ngay
);

-- Phien dang nhap: cookie giu token, bang chi luu hash.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_email ON sessions (email);

-- Don thuoc tai khoan nao (don cu: NULL, duoc gom khi dang nhap bang email trong bang hoi).
ALTER TABLE orders ADD COLUMN owner_email TEXT;
CREATE INDEX IF NOT EXISTS orders_owner ON orders (owner_email, created_at);
