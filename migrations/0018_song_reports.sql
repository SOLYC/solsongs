-- Bao cao bai hat vi pham (nut "Bao cao bai hat nay" tren trang /s va /a, mockup mockups/bao-cao-vi-pham.html).
CREATE TABLE IF NOT EXISTS song_reports (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  note TEXT,
  email TEXT,
  -- SHA-256 cua IP + ngay (khong luu IP tho): dem nguoi bao cao khac nhau, gioi han moi ngay
  reporter TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  notify_status TEXT
);
CREATE INDEX IF NOT EXISTS song_reports_order ON song_reports(order_id, created_at);
CREATE INDEX IF NOT EXISTS song_reports_reporter ON song_reports(reporter, created_at);
-- Go khoi link chia se: removed_by 'auto' (du bao cao) hoac 'team'. report_cleared_at: team xem va thay khong vi pham.
ALTER TABLE orders ADD COLUMN removed_at INTEGER;
ALTER TABLE orders ADD COLUMN removed_by TEXT;
ALTER TABLE orders ADD COLUMN report_cleared_at INTEGER;
