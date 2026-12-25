-- Admin day du, dot 1. Chi them cot va bang (v1 va ban chinh se dung chung database).
-- ref: ma khach dung trong duong dan /admin, de email khong nam tren URL. Khach moi: dien khi admin mo danh sach.
ALTER TABLE users ADD COLUMN ref TEXT;
ALTER TABLE users ADD COLUMN locked_at INTEGER;
ALTER TABLE users ADD COLUMN locked_by TEXT;
ALTER TABLE users ADD COLUMN lock_reason TEXT;
UPDATE users SET ref = lower(hex(randomblob(8))) WHERE ref IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS users_ref ON users(ref);

-- So chi tieu theo key: nha cung cap khong tra so nay qua API nen app tu cong moi luot goi.
-- key_tag la dau van tay (SHA-256, 10 ky tu) cua key, khong suy nguoc ra key duoc. day theo gio Viet Nam.
CREATE TABLE IF NOT EXISTS api_spend (
  day TEXT NOT NULL,
  provider TEXT NOT NULL,        -- runninghub | openai
  key_tag TEXT NOT NULL,
  kind TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  usd REAL NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, provider, key_tag, kind)
);
