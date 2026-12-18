-- Khieu nai tu trang /khieu-nai (dich vu & thanh toan, ban quyen & noi dung). Anh dinh kem nam trong KV BLOBS: claim/<id>/<n>.
CREATE TABLE IF NOT EXISTS claims (
  id TEXT PRIMARY KEY,               -- KN-YYMMDD-XXXX, khach dung ma nay khi lien he
  created_at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('service', 'copyright')),
  issue TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  user_email TEXT,                   -- tai khoan dang dang nhap luc gui (neu co)
  order_ref TEXT,                    -- ma don / link khach dan
  order_id TEXT,                     -- don tim thay tu order_ref
  description TEXT NOT NULL,
  links TEXT,                        -- ban quyen: link noi dung tren Solsong
  work TEXT,                         -- ban quyen: tac pham goc
  role TEXT,                         -- ban quyen: tu cach nguoi khieu nai
  files TEXT,                        -- JSON [{name, type, size}]
  file_token TEXT NOT NULL,          -- khoa xem anh qua link trong email noi bo
  consent_at INTEGER NOT NULL,
  ip TEXT,
  user_agent TEXT,
  status TEXT NOT NULL DEFAULT 'new',
  notify_status TEXT NOT NULL DEFAULT 'pending',   -- email bao ve hop thu ho tro
  ack_status TEXT NOT NULL DEFAULT 'pending'       -- email xac nhan cho khach
);
CREATE INDEX IF NOT EXISTS claims_email ON claims(email, created_at);
CREATE INDEX IF NOT EXISTS claims_time ON claims(created_at);
