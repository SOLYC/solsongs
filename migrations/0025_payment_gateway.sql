-- Phan biet giao dich tien that (live) voi cong thu (sandbox). Chi them cot, giao dich cu deu la sandbox.
-- Khong dung lai payment_attempts de noi CHECK cua environment: nhieu bang tham chieu toi no.
ALTER TABLE payment_attempts ADD COLUMN gateway TEXT NOT NULL DEFAULT 'sandbox' CHECK (gateway IN ('sandbox', 'live'));
