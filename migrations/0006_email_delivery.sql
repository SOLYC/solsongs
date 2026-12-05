-- Email "bai hat da xong" qua Gmail SMTP. Da chay tren D1 production ngay 2026-12-04 (ten file giu nguyen).
-- Don cu mac dinh 'skipped' (khong gui bu), don moi tao voi 'pending'.
ALTER TABLE orders ADD COLUMN email_status TEXT NOT NULL DEFAULT 'skipped';
ALTER TABLE orders ADD COLUMN email_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN email_error TEXT;
ALTER TABLE orders ADD COLUMN email_sent_at INTEGER;
ALTER TABLE orders ADD COLUMN email_next_attempt_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN email_busy_until INTEGER;
CREATE INDEX orders_email_pending ON orders (stage, email_status, email_next_attempt_at);
