-- Du lieu ca nhan (ref/GDPR.md muc 1-5, chinh sach src/content/policies/chinh-sach-bao-mat.md).
-- Ho so them so Zalo, phien ban dieu khoan da dong y, lan hoat dong gan nhat, han xoa tai khoan, muc nhac khi khong dung.
ALTER TABLE users ADD COLUMN phone TEXT;
ALTER TABLE users ADD COLUMN terms_version TEXT;
ALTER TABLE users ADD COLUMN terms_at INTEGER;
ALTER TABLE users ADD COLUMN last_seen_at INTEGER;     -- cap nhat toi da 1 lan/ngay khi dung phien
ALTER TABLE users ADD COLUMN delete_at INTEGER;        -- khach yeu cau xoa: xoa han vao luc nay (30 ngay an han)
ALTER TABLE users ADD COLUMN delete_requested_at INTEGER;
ALTER TABLE users ADD COLUMN inactive_warn INTEGER NOT NULL DEFAULT 0; -- 0 chua nhac, 1 da nhac truoc 30 ngay, 2 da nhac truoc 7 ngay

-- Lich su dong y / rut lai: bang chung ai dong y gi, phien ban nao, luc nao, tu dau.
CREATE TABLE IF NOT EXISTS consents (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  item TEXT NOT NULL,          -- terms
  granted INTEGER NOT NULL,    -- 1 dong y, 0 rut lai
  version TEXT NOT NULL,
  at INTEGER NOT NULL,
  ip TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS consents_email ON consents (email, at);

-- Nhat ky thay doi ho so (ten, email, so Zalo, yeu cau xoa/tai du lieu).
CREATE TABLE IF NOT EXISTS profile_log (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  action TEXT NOT NULL,        -- name | email | phone | export | delete_request | delete_cancel
  old_value TEXT,
  new_value TEXT,
  at INTEGER NOT NULL,
  ip TEXT
);
CREATE INDEX IF NOT EXISTS profile_log_email ON profile_log (email, at);

-- Ma xac nhan cho thao tac quan trong (doi email, tai du lieu, xoa tai khoan). Chi luu hash.
CREATE TABLE IF NOT EXISTS action_codes (
  email TEXT NOT NULL,
  purpose TEXT NOT NULL,       -- email | export | delete
  target TEXT,                 -- doi email: dia chi moi
  code_hash TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (email, purpose)
);

-- Ban sao du lieu: zip dung khi tai (khong luu file), link co token, het han sau 72 gio.
CREATE TABLE IF NOT EXISTS data_exports (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  downloads INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS data_exports_email ON data_exports (email, created_at);
