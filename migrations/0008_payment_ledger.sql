-- Commerce ledgers. Append-only; earlier 0006 collision and empty 0007 are preserved.
CREATE TABLE IF NOT EXISTS payment_attempts (
  payment_id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  provider TEXT NOT NULL CHECK (provider = 'vnpay'),
  environment TEXT NOT NULL CHECK (environment IN ('local', 'test')),
  tmn_code TEXT NOT NULL,
  txn_ref TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL,
  amount_vnd INTEGER NOT NULL CHECK (amount_vnd > 0),
  currency TEXT NOT NULL DEFAULT 'VND' CHECK (currency = 'VND'),
  chosen INTEGER NOT NULL CHECK (chosen >= 0),
  status TEXT NOT NULL CHECK (status IN ('CREATED','PENDING','PAID','FAILED','CANCELLED','EXPIRED','REVIEW_REQUIRED','REFUND_PENDING','PARTIALLY_REFUNDED','REFUNDED')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  paid_at INTEGER,
  provider_transaction_no TEXT,
  response_code TEXT,
  transaction_status TEXT,
  safe_metadata TEXT NOT NULL DEFAULT '{}',
  UNIQUE(order_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS payment_attempts_order ON payment_attempts(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS payment_attempts_pending ON payment_attempts(status, expires_at);

CREATE TABLE IF NOT EXISTS payment_items (
  payment_id TEXT NOT NULL REFERENCES payment_attempts(payment_id),
  product_id TEXT NOT NULL CHECK (product_id IN ('song','download','acoustic')),
  title_snapshot TEXT NOT NULL,
  unit_amount_vnd INTEGER NOT NULL CHECK (unit_amount_vnd > 0),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity = 1),
  PRIMARY KEY(payment_id, product_id)
);

CREATE TABLE IF NOT EXISTS payment_events (
  event_id TEXT PRIMARY KEY,
  payment_id TEXT REFERENCES payment_attempts(payment_id),
  txn_ref TEXT NOT NULL,
  event_type TEXT NOT NULL,
  response_code TEXT,
  transaction_status TEXT,
  amount_vnd INTEGER,
  received_at INTEGER NOT NULL,
  safe_metadata TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS payment_events_attempt ON payment_events(payment_id, received_at);

CREATE TABLE IF NOT EXISTS entitlements (
  order_id TEXT NOT NULL REFERENCES orders(id),
  product_id TEXT NOT NULL CHECK (product_id IN ('song','download','acoustic')),
  payment_id TEXT NOT NULL REFERENCES payment_attempts(payment_id),
  granted_at INTEGER NOT NULL,
  PRIMARY KEY(order_id, product_id)
);

CREATE TABLE IF NOT EXISTS fulfillment_jobs (
  job_id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  payment_id TEXT NOT NULL REFERENCES payment_attempts(payment_id),
  product_id TEXT NOT NULL CHECK (product_id = 'acoustic'),
  status TEXT NOT NULL CHECK (status IN ('QUEUED','PROCESSING','COMPLETED','FAILED','RETRYING')),
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(order_id, payment_id, product_id)
);
CREATE INDEX IF NOT EXISTS fulfillment_jobs_open ON fulfillment_jobs(status, updated_at);

CREATE TABLE IF NOT EXISTS payment_audit_logs (
  audit_id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  payment_id TEXT REFERENCES payment_attempts(payment_id),
  created_at INTEGER NOT NULL,
  safe_metadata TEXT NOT NULL DEFAULT '{}'
);
