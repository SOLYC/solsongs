-- Tro chuyen giua nguoi dung (thiet ke ref/solsongs-v3.2.html): nhan tin theo email, nhom, gui bai hat, tha tim.
CREATE TABLE IF NOT EXISTS convs (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  is_group INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL           -- luc co tin moi nhat (sap xep danh sach)
);

CREATE TABLE IF NOT EXISTS conv_members (
  conv_id TEXT NOT NULL,
  email TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  last_read_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (conv_id, email)
);
CREATE INDEX IF NOT EXISTS conv_members_email ON conv_members (email);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conv_id TEXT NOT NULL,
  sender TEXT NOT NULL,
  type TEXT NOT NULL,                   -- text | song | sys
  text TEXT,
  order_id TEXT,                        -- type = song
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_conv ON messages (conv_id, created_at);
CREATE INDEX IF NOT EXISTS messages_sender ON messages (sender, created_at);

CREATE TABLE IF NOT EXISTS hearts (
  message_id TEXT NOT NULL,
  email TEXT NOT NULL,
  PRIMARY KEY (message_id, email)
);

-- "Dang nghe": nhip bao moi vai giay khi dang phat bai trong cuoc tro chuyen
CREATE TABLE IF NOT EXISTS listening (
  conv_id TEXT NOT NULL,
  email TEXT NOT NULL,
  title TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (conv_id, email)
);
