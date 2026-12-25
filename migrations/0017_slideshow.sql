-- Video anh ky niem (slideshow) la san pham tra phi: mo rong CHECK cua payment_items va entitlements,
-- them cot trang thai slideshow (JSON) va khoa slides_busy cho buoc day job render.
-- SQLite khong sua duoc CHECK nen dung lai bang, giu nguyen du lieu (nhu 0011, 0012).
CREATE TABLE payment_items_new (
  payment_id TEXT NOT NULL REFERENCES payment_attempts(payment_id),
  product_id TEXT NOT NULL CHECK (product_id IN ('song','download','acoustic','karaoke','slideshow')),
  title_snapshot TEXT NOT NULL,
  unit_amount_vnd INTEGER NOT NULL CHECK (unit_amount_vnd > 0),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity = 1),
  PRIMARY KEY(payment_id, product_id)
);
INSERT INTO payment_items_new SELECT payment_id, product_id, title_snapshot, unit_amount_vnd, quantity FROM payment_items;
DROP TABLE payment_items;
ALTER TABLE payment_items_new RENAME TO payment_items;

CREATE TABLE entitlements_new (
  order_id TEXT NOT NULL REFERENCES orders(id),
  product_id TEXT NOT NULL CHECK (product_id IN ('song','download','acoustic','karaoke','slideshow')),
  payment_id TEXT NOT NULL REFERENCES payment_attempts(payment_id),
  granted_at INTEGER NOT NULL,
  PRIMARY KEY(order_id, product_id)
);
INSERT INTO entitlements_new SELECT order_id, product_id, payment_id, granted_at FROM entitlements;
DROP TABLE entitlements;
ALTER TABLE entitlements_new RENAME TO entitlements;

ALTER TABLE orders ADD COLUMN slideshow TEXT;
ALTER TABLE orders ADD COLUMN slides_busy INTEGER;
