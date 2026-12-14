-- Nhat ky moi lan trao doi voi VNPAY (IPN, Return URL, QueryDr, Refund): IP goi den, du lieu nhan/gui, ket qua tra ve.
-- VNPAY yeu cau luu toi thieu 2 thang: khong co job nao xoa bang nay.
CREATE TABLE IF NOT EXISTS vnpay_logs (
  log_id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  endpoint TEXT NOT NULL,
  ip TEXT,
  ip_allowed INTEGER,
  txn_ref TEXT,
  request TEXT NOT NULL,
  http_status INTEGER,
  response TEXT,
  error TEXT
);
CREATE INDEX IF NOT EXISTS vnpay_logs_txn ON vnpay_logs(txn_ref, created_at);
CREATE INDEX IF NOT EXISTS vnpay_logs_time ON vnpay_logs(created_at);
