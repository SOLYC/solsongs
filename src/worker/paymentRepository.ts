import type {ProductId} from './payment';

/** San pham moi (sau slideshow) ghi vao bang *_ext, xem migrations/0021_sing_video.sql; doc luon qua view *_all. */
const EXT: ReadonlySet<ProductId> = new Set<ProductId>(['sing']);

export type PaymentAttemptRow = {
  payment_id: string; order_id: string; txn_ref: string; idempotency_key: string; amount_vnd: number;
  currency: string; chosen: number; status: string; expires_at: number; tmn_code: string;
  provider_transaction_no: string | null; response_code: string | null; transaction_status: string | null;
};

type Statement = {
  bind(...values: unknown[]): Statement;
  first<T>(): Promise<T | null>;
  run(): Promise<{meta: {changes: number}}>;
  all<T>(): Promise<{results: T[]}>;
};
type D1 = {prepare(sql: string): Statement; batch(statements: Statement[]): Promise<unknown[]>};

export async function findPayment(db: D1, txnRef: string) {
  return db.prepare('SELECT * FROM payment_attempts WHERE txn_ref = ?').bind(txnRef).first<PaymentAttemptRow>();
}

export async function hasEntitlement(db: D1, orderId: string, product: string): Promise<boolean> {
  const row = await db.prepare('SELECT 1 AS yes FROM entitlements_all WHERE order_id = ? AND product_id = ? LIMIT 1').bind(orderId, product).first<{yes: number}>();
  return !!row;
}

export async function ownedProducts(db: D1, orderId: string): Promise<ProductId[]> {
  const {results} = await db.prepare('SELECT product_id FROM entitlements_all WHERE order_id = ?').bind(orderId).all<{product_id: ProductId}>();
  const row = await db.prepare('SELECT unlocked_at, dl_paid, acoustic, karaoke_paid FROM orders WHERE id = ?').bind(orderId).first<{unlocked_at: number | null; dl_paid: number; acoustic: string | null; karaoke_paid: number}>();
  const legacy: ProductId[] = [];
  if (row?.unlocked_at) legacy.push('song');
  if (row?.dl_paid) legacy.push('download');
  if (row?.karaoke_paid) legacy.push('karaoke');
  // Historical acoustic jobs were explicitly requested under simulated checkout; preserve their access.
  if (row?.acoustic) legacy.push('acoustic');
  return [...new Set([...results.map(r => r.product_id), ...legacy])];
}

/** Goi duoc nhan vien tang (khong co giao dich). */
export async function giftedProducts(db: D1, orderId: string): Promise<ProductId[]> {
  const {results} = await db.prepare('SELECT product_id FROM product_gifts WHERE order_id = ?').bind(orderId).all<{product_id: ProductId}>();
  return results.map(r => r.product_id);
}

/** Tang goi: ghi quyen va mo khoa trong mot lan. Goi khach da co (vua mua xong) thi bo qua. Tra ve cac goi thuc su duoc tang. */
export async function grantGifts(db: D1, g: {orderId: string; products: ProductId[]; staffId: string; reason: string; now: number}): Promise<ProductId[]> {
  const has = (p: string) => `EXISTS (SELECT 1 FROM product_gifts WHERE order_id = orders.id AND product_id = '${p}')`;
  const done = await db.batch([
    ...g.products.map(p => db.prepare(`INSERT INTO product_gifts(order_id, product_id, staff_id, reason, gifted_at)
      SELECT o.id, ?, ?, ?, ? FROM orders o WHERE o.id = ? AND o.stage = 'ready' AND o.unlocked_at IS NOT NULL AND o.cancelled_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM entitlements_all e WHERE e.order_id = o.id AND e.product_id = ?)`).bind(p, g.staffId, g.reason, g.now, g.orderId, p)),
    db.prepare(`UPDATE orders SET dl_paid = 1, updated_at = ? WHERE id = ? AND ${has('download')}`).bind(g.now, g.orderId),
    db.prepare(`UPDATE orders SET karaoke_paid = MAX(karaoke_paid, 1), updated_at = ? WHERE id = ? AND ${has('karaoke')}`).bind(g.now, g.orderId),
    // Viec thu acoustic can mot giao dich de gan vao: dung giao dich da mo khoa bai
    db.prepare(`INSERT OR IGNORE INTO fulfillment_jobs(job_id, order_id, payment_id, product_id, status, created_at, updated_at)
      SELECT ?, orders.id, (SELECT e.payment_id FROM entitlements e WHERE e.order_id = orders.id AND e.product_id = 'song'), 'acoustic', 'QUEUED', ?, ? FROM orders
      WHERE orders.id = ? AND ${has('acoustic')} AND EXISTS (SELECT 1 FROM entitlements e WHERE e.order_id = orders.id AND e.product_id = 'song')`).bind(crypto.randomUUID(), g.now, g.now, g.orderId),
  ]) as {meta: {changes: number}}[];
  return g.products.filter((_, i) => done[i].meta.changes === 1);
}

export async function createAttempt(db: D1, args: {
  paymentId: string; orderId: string; environment: string; gateway: string; tmnCode: string; txnRef: string;
  idempotencyKey: string; amount: number; chosen: number; now: number; expiresAt: number;
  items: {id: ProductId; title: string; amount: number}[];
}) {
  const statements = [
    db.prepare(`INSERT INTO payment_attempts
      (payment_id, order_id, provider, environment, gateway, tmn_code, txn_ref, idempotency_key, amount_vnd, currency, chosen, status, created_at, expires_at)
      VALUES (?, ?, 'vnpay', ?, ?, ?, ?, ?, ?, 'VND', ?, 'CREATED', ?, ?)
      ON CONFLICT(order_id, idempotency_key) DO NOTHING`)
      .bind(args.paymentId, args.orderId, args.environment, args.gateway, args.tmnCode, args.txnRef, args.idempotencyKey, args.amount, args.chosen, args.now, args.expiresAt),
    ...args.items.map(item => db.prepare(`INSERT INTO ${EXT.has(item.id) ? 'payment_items_ext' : 'payment_items'}(payment_id, product_id, title_snapshot, unit_amount_vnd)
      SELECT payment_id, ?, ?, ? FROM payment_attempts WHERE payment_id = ? ON CONFLICT(payment_id, product_id) DO NOTHING`)
      .bind(item.id, item.title, item.amount, args.paymentId)),
  ];
  await db.batch(statements);
  return db.prepare('SELECT * FROM payment_attempts WHERE order_id = ? AND idempotency_key = ?').bind(args.orderId, args.idempotencyKey).first<PaymentAttemptRow>();
}

export async function itemsForPayment(db: D1, paymentId: string) {
  const {results} = await db.prepare('SELECT product_id, title_snapshot, unit_amount_vnd, quantity FROM payment_items_all WHERE payment_id = ?').bind(paymentId).all<{
    product_id: ProductId; title_snapshot: string; unit_amount_vnd: number; quantity: number;
  }>();
  return results;
}

export async function settlePayment(db: D1, attempt: PaymentAttemptRow, event: {
  eventId: string; responseCode: string; transactionStatus: string; transactionNo: string; amount: number; now: number;
}) {
  // D1 batch is atomic. Conditional ledger transitions and UNIQUE entitlement keys make replay safe.
  // Verified money always wins over an attempt we closed ourselves (EXPIRED) or a failed try on the same TxnRef: the customer
  // gets the products unless another payment already granted them. A retry has its own transaction number, so it replaces the failed one.
  const stmts = [
    db.prepare(`INSERT OR IGNORE INTO payment_events(event_id, payment_id, txn_ref, event_type, response_code, transaction_status, amount_vnd, received_at)
      VALUES (?, ?, ?, 'IPN', ?, ?, ?, ?)`)
      .bind(event.eventId, attempt.payment_id, attempt.txn_ref, event.responseCode, event.transactionStatus, event.amount, event.now),
    db.prepare(`UPDATE payment_attempts SET status = CASE
        WHEN EXISTS (
          SELECT 1 FROM payment_items_all incoming
          JOIN entitlements_all existing ON existing.order_id = payment_attempts.order_id AND existing.product_id = incoming.product_id
          WHERE incoming.payment_id = payment_attempts.payment_id AND existing.payment_id != payment_attempts.payment_id
        ) THEN 'REVIEW_REQUIRED' ELSE 'PAID' END,
        paid_at = COALESCE(paid_at, ?), provider_transaction_no = ?, response_code = ?, transaction_status = ?
      WHERE payment_id = ? AND status IN ('CREATED','PENDING','FAILED','CANCELLED','EXPIRED') AND amount_vnd = ? AND tmn_code = ?`)
      .bind(event.now, event.transactionNo, event.responseCode, event.transactionStatus, attempt.payment_id, event.amount, attempt.tmn_code),
    ...['', '_ext'].map(t => db.prepare(`INSERT OR IGNORE INTO entitlements${t}(order_id, product_id, payment_id, granted_at)
      SELECT p.order_id, i.product_id, p.payment_id, ? FROM payment_attempts p JOIN payment_items${t} i ON i.payment_id = p.payment_id
      WHERE p.payment_id = ? AND p.status = 'PAID'`)
      .bind(event.now, attempt.payment_id)),
    db.prepare(`UPDATE orders SET unlocked_at = COALESCE(unlocked_at, ?), chosen = COALESCE(chosen, ?), pick = COALESCE(pick, ?), share_code = COALESCE(share_code, ?), updated_at = ?
      WHERE id = ? AND EXISTS (SELECT 1 FROM entitlements_all WHERE order_id = ? AND product_id = 'song')`)
      .bind(event.now, attempt.chosen, String(attempt.chosen), crypto.randomUUID().replace(/-/g, '').slice(0, 8), event.now, attempt.order_id, attempt.order_id),
    db.prepare(`UPDATE orders SET dl_paid = 1, updated_at = ? WHERE id = ? AND EXISTS (SELECT 1 FROM entitlements_all WHERE order_id = ? AND product_id = 'download')`)
      .bind(event.now, attempt.order_id, attempt.order_id),
    db.prepare(`UPDATE orders SET karaoke_paid = MAX(karaoke_paid, 1), updated_at = ? WHERE id = ? AND EXISTS (SELECT 1 FROM entitlements_all WHERE order_id = ? AND product_id = 'karaoke')`)
      .bind(event.now, attempt.order_id, attempt.order_id),
    db.prepare(`INSERT OR IGNORE INTO fulfillment_jobs(job_id, order_id, payment_id, product_id, status, created_at, updated_at)
      SELECT ?, p.order_id, p.payment_id, 'acoustic', 'QUEUED', ?, ? FROM payment_attempts p JOIN payment_items_all i ON i.payment_id = p.payment_id
      WHERE p.payment_id = ? AND p.status = 'PAID' AND i.product_id = 'acoustic'`)
      .bind(crypto.randomUUID(), event.now, event.now, attempt.payment_id),
  ];
  await db.batch(stmts);
  const settled = await db.prepare('SELECT status, amount_vnd, provider_transaction_no FROM payment_attempts WHERE payment_id = ?').bind(attempt.payment_id).first<{status: string; amount_vnd: number; provider_transaction_no: string | null}>();
  return settled?.status === 'PAID' && settled.amount_vnd === event.amount && settled.provider_transaction_no === event.transactionNo;
}

export async function paymentStatus(db: D1, paymentId: string) {
  await db.prepare("UPDATE payment_attempts SET status = 'EXPIRED' WHERE payment_id = ? AND status IN ('CREATED','PENDING') AND expires_at <= ?").bind(paymentId, Date.now()).run();
  return db.prepare('SELECT payment_id, order_id, txn_ref, amount_vnd, currency, status, created_at, expires_at, paid_at, response_code FROM payment_attempts WHERE payment_id = ?').bind(paymentId).first<{
    payment_id: string; order_id: string; txn_ref: string; amount_vnd: number; currency: string; status: string; created_at: number; expires_at: number; paid_at: number | null; response_code: string | null;
  }>();
}

export async function paymentItemsByAttempt(db: D1, paymentId: string) {
  return itemsForPayment(db, paymentId);
}
