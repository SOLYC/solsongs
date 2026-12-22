-- He quan tri /admin (thiet ke ref/2-Solsong-Admin-v2.1, mockup mockups/admin.html).
-- Tai khoan nhan vien tach han bang users cua khach.
CREATE TABLE IF NOT EXISTS staff (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL,                -- ma vai tro chinh (src/shared/admin.ts)
  status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'locked')),
  totp_secret TEXT,                  -- AES-GCM bang secret ADMIN_SECRET
  totp_step INTEGER NOT NULL DEFAULT 0, -- buoc TOTP da dung gan nhat (chong dung lai ma)
  created_at INTEGER NOT NULL,
  last_login_at INTEGER,
  lock_reason TEXT
);

CREATE TABLE IF NOT EXISTS staff_login (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  sends_today INTEGER NOT NULL DEFAULT 1,
  day TEXT NOT NULL,
  -- Sau khi dung ma email: ve tam cho buoc TOTP
  ticket_hash TEXT,
  ticket_expires_at INTEGER,
  totp_tries INTEGER NOT NULL DEFAULT 0,
  pending_secret TEXT                -- lan dau: khoa TOTP cho kich hoat (da ma hoa)
);

CREATE TABLE IF NOT EXISTS staff_sessions (
  token_hash TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS staff_sessions_staff ON staff_sessions(staff_id);

-- Uy quyen co han cho cac quyen danh dau U trong ma tran
CREATE TABLE IF NOT EXISTS staff_delegations (
  id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL,
  perm TEXT NOT NULL,
  limit_vnd INTEGER,                 -- tran tien (F06, F07); NULL = khong ap dung
  starts_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  approval_id TEXT,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS staff_delegations_staff ON staff_delegations(staff_id, perm);

-- De nghi can nguoi thu hai duyet: nhan su (A01/A02 -> A03), go bai hat (C08 -> C09)
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  target TEXT NOT NULL,              -- email nhan vien hoac ma don
  payload TEXT NOT NULL DEFAULT '{}',
  reason TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applying', 'approved', 'rejected')),
  decided_by TEXT,
  decided_at INTEGER,
  decide_reason TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS approvals_open ON approvals(kind, target) WHERE status IN ('pending', 'applying');
CREATE INDEX IF NOT EXISTS approvals_status ON approvals(status, created_at);

CREATE TABLE IF NOT EXISTS refund_requests (
  id TEXT PRIMARY KEY,               -- HT-YYMMDD-XXXX
  payment_id TEXT NOT NULL REFERENCES payment_attempts(payment_id),
  amount_vnd INTEGER NOT NULL CHECK (amount_vnd > 0),
  reason TEXT NOT NULL,
  customer_at INTEGER,               -- luc khach yeu cau (NULL = thieu moc)
  basis_at INTEGER,                  -- luc nhan san pham hoac phat sinh loi, de xet moc 6 gio
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  edited_by TEXT NOT NULL,           -- nguoi sua noi dung cuoi: khong duoc duyet
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'returned', 'rejected', 'approved', 'sending', 'sent', 'unknown', 'done', 'failed')),
  decided_by TEXT,
  decided_at INTEGER,
  decide_reason TEXT,
  sent_by TEXT,
  sent_at INTEGER,
  provider_code TEXT,
  prev_status TEXT,                  -- trang thai payment_attempts truoc khi gui lenh
  closed_by TEXT,
  closed_at INTEGER,
  evidence TEXT
);
-- Moi khoan thu chi co mot de nghi dang mo
CREATE UNIQUE INDEX IF NOT EXISTS refund_requests_open ON refund_requests(payment_id)
  WHERE status IN ('pending', 'returned', 'approved', 'sending', 'sent', 'unknown');

-- Nguoi phu trach don
CREATE TABLE IF NOT EXISTS order_assignments (
  order_id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL,
  assigned_by TEXT NOT NULL,
  assigned_at INTEGER NOT NULL,
  note TEXT
);
CREATE INDEX IF NOT EXISTS order_assignments_staff ON order_assignments(staff_id);

-- Xu ly khieu nai
ALTER TABLE claims ADD COLUMN team TEXT NOT NULL DEFAULT 'CS';   -- CS | RT
ALTER TABLE claims ADD COLUMN assignee TEXT;
ALTER TABLE claims ADD COLUMN waiting_on TEXT;                   -- TC | QV: dang cho bo phan khac
ALTER TABLE claims ADD COLUMN first_reply_at INTEGER;
ALTER TABLE claims ADD COLUMN closed_at INTEGER;
UPDATE claims SET team = 'RT' WHERE kind = 'copyright';
CREATE INDEX IF NOT EXISTS claims_queue ON claims(status, team, assignee);

CREATE TABLE IF NOT EXISTS claim_events (
  id TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  staff_id TEXT NOT NULL,
  type TEXT NOT NULL,                -- take | assign | note | reply | transfer | result | close | reopen
  body TEXT,
  mail_status TEXT                   -- reply: sent | failed | skipped
);
CREATE INDEX IF NOT EXISTS claim_events_claim ON claim_events(claim_id, at);

-- Luc bai xong lan dau, de tinh thoi gian tao. Don cu: NULL (khong co moc).
ALTER TABLE orders ADD COLUMN ready_at INTEGER;

CREATE TABLE IF NOT EXISTS staff_audit (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  staff_id TEXT,
  staff_name TEXT,
  role TEXT,
  perm TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  result TEXT NOT NULL,              -- allow | deny
  reason TEXT
);
CREATE INDEX IF NOT EXISTS staff_audit_at ON staff_audit(at);
CREATE INDEX IF NOT EXISTS staff_audit_target ON staff_audit(target, at);
-- Khong ai sua hoac xoa nhat ky, ke ca loi trong code
CREATE TRIGGER IF NOT EXISTS staff_audit_no_update BEFORE UPDATE ON staff_audit BEGIN SELECT RAISE(ABORT, 'staff_audit is append-only'); END;
CREATE TRIGGER IF NOT EXISTS staff_audit_no_delete BEFORE DELETE ON staff_audit BEGIN SELECT RAISE(ABORT, 'staff_audit is append-only'); END;
