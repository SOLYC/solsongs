-- Karaoke thanh san pham tra phi qua cong thanh toan: mo rong CHECK cua payment_items.
-- SQLite khong sua duoc CHECK nen dung lai bang, giu nguyen du lieu.
CREATE TABLE payment_items_new (
  payment_id TEXT NOT NULL REFERENCES payment_attempts(payment_id),
  product_id TEXT NOT NULL CHECK (product_id IN ('song','download','acoustic','karaoke')),
  title_snapshot TEXT NOT NULL,
  unit_amount_vnd INTEGER NOT NULL CHECK (unit_amount_vnd > 0),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity = 1),
  PRIMARY KEY(payment_id, product_id)
);
INSERT INTO payment_items_new SELECT payment_id, product_id, title_snapshot, unit_amount_vnd, quantity FROM payment_items;
DROP TABLE payment_items;
ALTER TABLE payment_items_new RENAME TO payment_items;
