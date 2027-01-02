-- Tro ly ho tro khach (src/worker/supportChat.ts). Chi them bang moi.
-- who: email tai khoan, hoac 'g:<ma ngau nhien trong cookie>' khi chua dang nhap. Giu 30 ngay.
CREATE TABLE IF NOT EXISTS support_messages (
  id TEXT PRIMARY KEY,
  who TEXT NOT NULL,
  role TEXT NOT NULL,          -- khach | tro_ly
  text TEXT NOT NULL,
  meta TEXT,                   -- JSON: the, nut bam, noi dung dien san cho khieu nai
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS support_messages_who ON support_messages(who, created_at);
CREATE INDEX IF NOT EXISTS support_messages_time ON support_messages(created_at);
-- So cau da hoi trong ngay (gio VN). key: nhu who, hoac 'ip:<bam>' chung cho khach chua dang nhap.
CREATE TABLE IF NOT EXISTS support_usage (
  day TEXT NOT NULL,
  key TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (day, key)
);
