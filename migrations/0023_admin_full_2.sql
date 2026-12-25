-- Admin day du, dot 2. Chi them cot va bang (v1 va ban chinh se dung chung database).
-- Xu ly don: chay lai buoc loi, tang luot tao lai, huy, hang cho lam lai.
ALTER TABLE orders ADD COLUMN bonus_regens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN reruns INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN rerun_at INTEGER;
ALTER TABLE orders ADD COLUMN cancelled_at INTEGER;
ALTER TABLE orders ADD COLUMN cancel_reason TEXT;
ALTER TABLE orders ADD COLUMN redo_at INTEGER;
ALTER TABLE orders ADD COLUMN redo_note TEXT;

-- Cham diem hai long tu email dong yeu cau. rate_token la "chia khoa" trong link.
ALTER TABLE claims ADD COLUMN rate_token TEXT;
ALTER TABLE claims ADD COLUMN rating INTEGER;
ALTER TABLE claims ADD COLUMN rated_at INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS claims_rate ON claims(rate_token);

-- Nhat ky: gia tri truoc va sau khi doi. Khong ghi noi dung hay lien he cua khach.
ALTER TABLE staff_audit ADD COLUMN old_value TEXT;
ALTER TABLE staff_audit ADD COLUMN new_value TEXT;

-- Moi luot goi dich vu ngoai: xong hay loi, mat bao lau. Giu 100 ngay. Khong ghi prompt hay cau tra loi.
CREATE TABLE IF NOT EXISTS api_calls (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  provider TEXT NOT NULL,
  kind TEXT NOT NULL,
  ok INTEGER NOT NULL,
  ms INTEGER,                    -- NULL: khong do duoc
  tokens INTEGER NOT NULL DEFAULT 0,
  usd REAL NOT NULL DEFAULT 0,
  error TEXT                     -- nhom loi, khong phai loi goc
);
CREATE INDEX IF NOT EXISTS api_calls_at ON api_calls(at);

-- Chi phi nhap tay moi thang. amount theo don vi cua khoan (USD hoac dong).
CREATE TABLE IF NOT EXISTS manual_costs (
  month TEXT NOT NULL,           -- 2026-12
  item TEXT NOT NULL,
  amount REAL NOT NULL,
  note TEXT,
  by_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (month, item)
);

-- Ket qua doi soat tep VNPAY moi thang (lan sau de len lan truoc). Khong luu tep goc.
CREATE TABLE IF NOT EXISTS recon_runs (
  month TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  by_id TEXT NOT NULL,
  result TEXT NOT NULL
);

-- Canh bao bat thuong ve nhan vien.
CREATE TABLE IF NOT EXISTS staff_alerts (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,            -- country | views | codes
  staff_id TEXT NOT NULL,
  detail TEXT NOT NULL,
  seen_by TEXT,
  seen_at INTEGER,
  outcome TEXT                   -- seen | locked
);
CREATE INDEX IF NOT EXISTS staff_alerts_at ON staff_alerts(at);
