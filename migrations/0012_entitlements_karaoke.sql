-- Karaoke la san pham tra phi: mo rong CHECK cua entitlements (INSERT OR IGNORE se lang le bo qua neu CHECK sai).
CREATE TABLE entitlements_new (
  order_id TEXT NOT NULL REFERENCES orders(id),
  product_id TEXT NOT NULL CHECK (product_id IN ('song','download','acoustic','karaoke')),
  payment_id TEXT NOT NULL REFERENCES payment_attempts(payment_id),
  granted_at INTEGER NOT NULL,
  PRIMARY KEY(order_id, product_id)
);
INSERT INTO entitlements_new SELECT order_id, product_id, payment_id, granted_at FROM entitlements;
DROP TABLE entitlements;
ALTER TABLE entitlements_new RENAME TO entitlements;
