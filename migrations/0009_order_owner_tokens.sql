-- Each order receives an independent owner bearer token. Existing rows get random tokens too.
ALTER TABLE orders ADD COLUMN owner_token TEXT;
UPDATE orders SET owner_token = lower(hex(randomblob(32))) WHERE owner_token IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS orders_owner_token ON orders(owner_token);
