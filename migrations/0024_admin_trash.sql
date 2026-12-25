-- Thung rac cua admin: bai hat hoac video da xoa, giu 7 ngay de khoi phuc roi xoa han. Chi them bang.
CREATE TABLE IF NOT EXISTS trash (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  what TEXT NOT NULL CHECK (what IN ('all', 'video')),
  data TEXT,                     -- JSON: gia tri cu de khoi phuc; xoa han thi NULL
  reason TEXT NOT NULL,
  by_id TEXT NOT NULL,
  by_name TEXT NOT NULL,
  at INTEGER NOT NULL,
  purge_at INTEGER,              -- NULL: khong tu xoa han (ban thu v1, ai cung vao duoc)
  restored_at INTEGER,
  purged_at INTEGER
);
CREATE INDEX IF NOT EXISTS trash_order ON trash(order_id);
CREATE INDEX IF NOT EXISTS trash_due ON trash(purge_at) WHERE restored_at IS NULL AND purged_at IS NULL;
