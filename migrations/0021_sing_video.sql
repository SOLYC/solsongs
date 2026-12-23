-- "Video ban hat": anh chan dung -> video nguoi do hat. Chi THEM cot, bang va view, khong dung lai bang nao
-- (ban thu v1 va ban chinh se dung chung database).
-- payment_items va entitlements co CHECK liet ke san pham nen san pham moi ghi vao bang *_ext (khong CHECK);
-- code doc qua view *_all.
ALTER TABLE orders ADD COLUMN sing_video TEXT;
ALTER TABLE orders ADD COLUMN sing_busy INTEGER;

CREATE TABLE payment_items_ext (
  payment_id TEXT NOT NULL REFERENCES payment_attempts(payment_id),
  product_id TEXT NOT NULL,
  title_snapshot TEXT NOT NULL,
  unit_amount_vnd INTEGER NOT NULL CHECK (unit_amount_vnd > 0),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity = 1),
  PRIMARY KEY(payment_id, product_id)
);
CREATE TABLE entitlements_ext (
  order_id TEXT NOT NULL REFERENCES orders(id),
  product_id TEXT NOT NULL,
  payment_id TEXT NOT NULL REFERENCES payment_attempts(payment_id),
  granted_at INTEGER NOT NULL,
  PRIMARY KEY(order_id, product_id)
);
CREATE VIEW payment_items_all AS
  SELECT payment_id, product_id, title_snapshot, unit_amount_vnd, quantity FROM payment_items
  UNION ALL SELECT payment_id, product_id, title_snapshot, unit_amount_vnd, quantity FROM payment_items_ext;
CREATE VIEW entitlements_all AS
  SELECT order_id, product_id, payment_id, granted_at FROM entitlements
  UNION ALL SELECT order_id, product_id, payment_id, granted_at FROM entitlements_ext;
