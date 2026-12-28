-- Goi nhan vien tang khach (Admin > Don hang > Tang goi). Khong co giao dich nen khong nam trong so cai thanh toan va khong tinh doanh thu.
-- Chi THEM bang; view entitlements_all duoc tao lai de moi cho kiem tra quyen thay ca goi tang (payment_id = 'gift').
-- Khong dat khoa ngoai toi orders: xoa du lieu khach van phai xoa duoc dong don khong co giao dich.
CREATE TABLE product_gifts (
  order_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  gifted_at INTEGER NOT NULL,
  PRIMARY KEY(order_id, product_id)
);
DROP VIEW entitlements_all;
CREATE VIEW entitlements_all AS
  SELECT order_id, product_id, payment_id, granted_at FROM entitlements
  UNION ALL SELECT order_id, product_id, payment_id, granted_at FROM entitlements_ext
  UNION ALL SELECT order_id, product_id, 'gift' AS payment_id, gifted_at AS granted_at FROM product_gifts;
