// VNPAY va hoan tien trong admin. Khong co nut "danh dau da thanh toan": khoan thu chi doi khi cong xac nhan.
// Hoan tien: nguoi lap (F05) -> nguoi khac duyet (F06) -> gui lenh dung mot lan (F07) -> xac nhan co bang chung (F03).
import type {Badge, PayFilter, PaymentRow, PayView, RefundStatus, RefundView} from '../../shared/admin';
import {REFUND_LABEL} from '../../shared/admin';
import {formatVnpayDate, paymentConfig, queryVnpayTransaction, refundVnpayTransaction} from '../payment';
import {findPayment, settlePayment} from '../paymentRepository';
import type {Env} from '../pipeline';
import {logVnpay} from '../vnpayGuard';
import {AdminError, audit, auditStmt, body, type Ctx, dayId, has, HIDDEN, multiLine, need, oneLine, refuse, type Staff, staffNames} from './guard';

export const PRODUCT_LABEL: Record<string, string> = {song: 'Cơ bản', download: 'Tải chất lượng cao', acoustic: 'Acoustic', karaoke: 'Karaoke', slideshow: 'Video ảnh', sing: 'Video bạn hát'};
const HOUR = 3600_000;
/** Da gui yeu cau hoan trong 6 gio ke tu khi nhan san pham hoac phat sinh loi; xu ly trong 72 gio tu luc duyet (chinh sach hoan tien). */
const WINDOW_MS = 6 * HOUR;
const DUE_MS = 72 * HOUR;
/** Lenh dang gui ma worker chet giua chung: sau 2 phut coi nhu chua ro ket qua. */
const STUCK_MS = 2 * 60_000;
const OPEN = "('pending','returned','approved','sending','sent','unknown')";

/** Dau ky theo gio Viet Nam: 1 = hom nay, 7, 30 ngay (gom hom nay). */
export function periodStart(days: number, now = Date.now()): number {
  const midnight = Math.floor((now + 7 * HOUR) / 86400_000) * 86400_000 - 7 * HOUR;
  return midnight - (days - 1) * 86400_000;
}
export const periodDays = (v: string | undefined) => (v === '1' ? 1 : v === '30' ? 30 : 7);

/** Ban thu v1 chot thanh toan gia lap voi ma giao dich GIALAP...: khong co o VNPAY nen khong tra soat, khong hoan. */
export const SIM_PREFIX = 'GIALAP';
const PAY_BADGE: Record<string, Badge> = {
  CREATED: {tone: 'warn', text: 'Mới tạo'}, PENDING: {tone: 'warn', text: 'Chờ cổng'}, PAID: {tone: 'ok', text: 'Đã thu'},
  FAILED: {tone: 'none', text: 'Thất bại'}, CANCELLED: {tone: 'none', text: 'Huỷ'}, EXPIRED: {tone: 'none', text: 'Hết hạn'},
  REVIEW_REQUIRED: {tone: 'bad', text: 'Cần đối soát'}, REFUND_PENDING: {tone: 'warn', text: 'Đang hoàn'},
  PARTIALLY_REFUNDED: {tone: 'info', text: 'Hoàn một phần'}, REFUNDED: {tone: 'none', text: 'Đã hoàn'},
};
type Raw = {
  payment_id: string; order_id: string; txn_ref: string; amount_vnd: number; status: string; created_at: number; expires_at: number; paid_at: number | null;
  items: string | null; missing: string | null; dup: number; claim: number; refunded: number; opened: number; sim: number;
};
const MISSING_ITEMS = `(SELECT group_concat(i.product_id) FROM payment_items_all i LEFT JOIN entitlements_all e ON e.order_id = p.order_id AND e.product_id = i.product_id WHERE i.payment_id = p.payment_id AND e.order_id IS NULL)`;
const COLS = `p.payment_id, p.order_id, p.txn_ref, p.amount_vnd, p.status, p.created_at, p.expires_at, p.paid_at,
  COALESCE(p.provider_transaction_no LIKE '${SIM_PREFIX}%', 0) AS sim,
  (SELECT group_concat(product_id) FROM payment_items_all i WHERE i.payment_id = p.payment_id) AS items,
  CASE WHEN p.status IN ('PAID','PARTIALLY_REFUNDED') THEN ${MISSING_ITEMS} END AS missing,
  EXISTS (SELECT 1 FROM payment_items_all i JOIN entitlements_all e ON e.order_id = p.order_id AND e.product_id = i.product_id AND e.payment_id != p.payment_id WHERE i.payment_id = p.payment_id) AS dup,
  EXISTS (SELECT 1 FROM claims k WHERE k.order_id = p.order_id AND k.status != 'closed' AND k.kind = 'service') AS claim,
  (SELECT COALESCE(SUM(amount_vnd), 0) FROM refund_requests r WHERE r.payment_id = p.payment_id AND r.status = 'done') AS refunded,
  (SELECT COALESCE(SUM(amount_vnd), 0) FROM refund_requests r WHERE r.payment_id = p.payment_id AND r.status IN ${OPEN}) AS opened`;
const FILTER: Record<PayFilter, string> = {
  check: `(p.status = 'REVIEW_REQUIRED' OR (p.status IN ('PAID','PARTIALLY_REFUNDED') AND ${MISSING_ITEMS} IS NOT NULL)
    OR (p.status IN ('CREATED','PENDING','EXPIRED') AND p.created_at > ?1 - 604800000 AND EXISTS (SELECT 1 FROM claims k WHERE k.order_id = p.order_id AND k.status != 'closed' AND k.kind = 'service')
      AND NOT EXISTS (SELECT 1 FROM payment_attempts q WHERE q.order_id = p.order_id AND q.paid_at IS NOT NULL)))`,
  paid: 'p.paid_at IS NOT NULL AND ?1 > 0',
  pending: "p.status IN ('CREATED','PENDING') AND p.expires_at > ?1",
  failed: "(p.status IN ('FAILED','CANCELLED','EXPIRED') OR (p.status IN ('CREATED','PENDING') AND p.expires_at <= ?1))",
};
export const isSimulated = (transactionNo: string | null | undefined) => !!transactionNo?.startsWith(SIM_PREFIX);
const SIM_REFUSE = 'Giao dịch giả lập của bản thử, không có ở VNPAY nên không tra soát hay hoàn được.';
const labels = (s: string | null) => (s ? s.split(',').map(x => PRODUCT_LABEL[x] ?? x) : []);
function toRow(r: Raw): PaymentRow {
  const waiting = r.status === 'CREATED' || r.status === 'PENDING';
  const expired = waiting && r.expires_at <= Date.now();
  const missing = labels(r.missing);
  const refundableNow = ['PAID', 'REVIEW_REQUIRED'].includes(r.status) || (r.status === 'PARTIALLY_REFUNDED' && r.refunded > 0);
  return {
    ref: r.txn_ref, orderId: r.order_id, createdAt: r.created_at, paidAt: r.paid_at, amount: r.amount_vnd,
    status: expired ? PAY_BADGE.EXPIRED : (PAY_BADGE[r.status] ?? {tone: 'none', text: r.status}), items: labels(r.items), missing,
    issue: r.sim ? 'Giao dịch giả lập (bản thử)' : r.status === 'REVIEW_REQUIRED' ? (r.dup ? 'Nghi trả trùng: gói này đã trả ở lượt khác' : 'Tiền về sau khi lượt đã đóng')
      : missing.length ? 'Đã thu, chưa cấp quyền' : r.claim && !r.paid_at ? 'Khách khiếu nại, cổng chưa xác nhận' : null,
    refundable: !r.sim && refundableNow && r.paid_at ? Math.max(0, r.amount_vnd - r.refunded - r.opened) : 0,
  };
}
export async function paymentRows(env: Env, where: string, args: unknown[]): Promise<PaymentRow[]> {
  return (await env.DB.prepare(`SELECT ${COLS} FROM payment_attempts p WHERE ${where} ORDER BY p.created_at DESC LIMIT 50`).bind(...args).all<Raw>()).results.map(toRow);
}

/** So tong theo ky: thu tinh theo luc cong xac nhan, hoan tinh theo luc co bang chung. */
export async function moneyKpis(env: Env, days: number) {
  const now = Date.now();
  const from = periodStart(days, now);
  const prev = from - days * 86400_000;
  const [paid, before, back] = await Promise.all([
    env.DB.prepare('SELECT COALESCE(SUM(amount_vnd), 0) AS sum, COUNT(DISTINCT order_id) AS orders FROM payment_attempts WHERE paid_at >= ?').bind(from).first<{sum: number; orders: number}>(),
    env.DB.prepare('SELECT COALESCE(SUM(amount_vnd), 0) AS sum FROM payment_attempts WHERE paid_at >= ? AND paid_at < ?').bind(prev, prev + (now - from)).first<{sum: number}>(),
    env.DB.prepare("SELECT COALESCE(SUM(amount_vnd), 0) AS sum, COUNT(*) AS n FROM refund_requests WHERE status = 'done' AND closed_at >= ?").bind(from).first<{sum: number; n: number}>(),
  ]);
  return {gross: paid!.sum, prevGross: before!.sum, refunded: back!.sum, refundCount: back!.n, net: paid!.sum - back!.sum, orders: paid!.orders};
}
export async function payCounts(env: Env): Promise<Record<PayFilter, number>> {
  const now = Date.now();
  const keys = Object.keys(FILTER) as PayFilter[];
  const res = await env.DB.batch<{n: number}>(keys.map(k => env.DB.prepare(`SELECT COUNT(*) AS n FROM payment_attempts p WHERE ${FILTER[k]}`).bind(now)));
  return Object.fromEntries(keys.map((k, i) => [k, res[i].results[0].n])) as Record<PayFilter, number>;
}

export async function payView(c: Ctx) {
  await need(c, 'F02', 'Xem giao dịch VNPAY');
  const f = (c.req.query('f') ?? 'check') as PayFilter;
  const q = oneLine(c.req.query('q'), 80);
  const [kpis, counts, rows, refunds] = await Promise.all([
    moneyKpis(c.env, periodDays(c.req.query('days'))),
    payCounts(c.env),
    q ? paymentRows(c.env, 'p.txn_ref = ?1 OR p.order_id = ?1', [q]) : paymentRows(c.env, FILTER[f] ?? FILTER.check, [Date.now()]),
    refundViews(c.env, c.get('staff')),
  ]);
  return c.json({kpis, counts, rows, refunds} satisfies PayView);
}

// ── Tra soat ──
function gateway(env: Env, tmnCode: string) {
  const r = paymentConfig(env as unknown as Record<string, unknown>);
  if (!r.config || !r.queryUrl) throw new AdminError('Cổng VNPAY chưa cấu hình xong trên bản này.', 503);
  // Giao dich tao bang ma ket noi khac (vd sandbox truoc ngay chay that): cong hien tai khong co
  if (tmnCode !== r.config.tmnCode) throw new AdminError('Giao dịch này tạo ở cổng VNPAY khác (trước khi đổi mã kết nối), không tra soát hay hoàn qua cổng hiện tại được.', 409);
  return {config: r.config, queryUrl: r.queryUrl};
}
const ip = (c: Ctx) => c.req.header('CF-Connecting-IP') ?? '127.0.0.1';

export async function queryDr(c: Ctx) {
  const ref = c.req.param('ref') ?? '';
  await need(c, 'F03', 'Tra soát VNPAY', ref);
  const attempt = await findPayment(c.env.DB, ref);
  if (!attempt) return refuse(c, 'F03', 'Tra soát VNPAY', ref, 'Không có giao dịch', HIDDEN, 404);
  if (isSimulated(attempt.provider_transaction_no)) throw new AdminError(SIM_REFUSE, 409);
  const {config, queryUrl} = gateway(c.env, attempt.tmn_code);
  const s = c.get('staff');
  await audit(c, {perm: 'F03', action: 'Tra soát VNPAY', target: ref});
  const created = await c.env.DB.prepare('SELECT created_at FROM payment_attempts WHERE payment_id = ?').bind(attempt.payment_id).first<{created_at: number}>();
  const args = {txnRef: ref, transactionDate: formatVnpayDate(new Date(created!.created_at)), orderInfo: `QueryDr ${ref}`};
  const res = await queryVnpayTransaction(config, queryUrl, {...args, ipAddress: ip(c), transactionNo: attempt.provider_transaction_no ?? undefined});
  await logVnpay(c.env.DB, {direction: 'out', endpoint: 'querydr', txnRef: ref, request: JSON.stringify({...args, requestId: res.requestId}), httpStatus: res.httpStatus, response: JSON.stringify(res.body)});
  const code = String(res.body.vnp_ResponseCode ?? '');
  const state = String(res.body.vnp_TransactionStatus ?? '');
  let settled = false;
  // Chi chot khi chu ky dung va so tien khop; settlePayment khong dong den khoan da chot
  if (res.signatureValid && code === '00' && state === '00' && ['CREATED', 'PENDING', 'FAILED', 'CANCELLED', 'EXPIRED'].includes(attempt.status) && Number(res.body.vnp_Amount) === attempt.amount_vnd * 100) {
    const no = String(res.body.vnp_TransactionNo ?? '0');
    settled = await settlePayment(c.env.DB, attempt, {eventId: `querydr:${ref}:${no}:${code}:${state}`, responseCode: code, transactionStatus: state, transactionNo: no, amount: attempt.amount_vnd, now: Date.now()});
  }
  await c.env.DB.prepare('INSERT INTO payment_audit_logs(audit_id, actor, action, payment_id, created_at, safe_metadata) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), s.id, 'QUERYDR', attempt.payment_id, Date.now(), JSON.stringify({requestId: res.requestId, httpStatus: res.httpStatus, signatureValid: res.signatureValid, code, state, settled})).run();
  const STATE: Record<string, string> = {'00': 'Giao dịch thành công', '01': 'Chưa hoàn tất', '02': 'Giao dịch lỗi', '04': 'Đảo: đã trừ tiền nhưng chưa thành công ở VNPAY', '05': 'VNPAY đang xử lý hoàn', '06': 'Đã gửi yêu cầu hoàn sang ngân hàng', '07': 'Nghi ngờ gian lận', '09': 'Yêu cầu hoàn bị từ chối'};
  const text = !res.signatureValid ? 'VNPAY không trả lời hợp lệ. Thử lại sau, chưa kết luận được gì.'
    : code === '91' ? 'VNPAY không có giao dịch này.' : code !== '00' ? `VNPAY từ chối tra cứu (mã ${code}).`
    : `${STATE[state] ?? `Trạng thái ${state}`}.${settled ? ' Đã ghi thu và cấp quyền.' : ''}`;
  return c.json({text, settled});
}

// ── Hoan tien ──
type RefundRaw = {
  id: string; payment_id: string; amount_vnd: number; reason: string; customer_at: number | null; basis_at: number | null; created_by: string; created_at: number; edited_by: string;
  version: number; status: RefundStatus; decided_by: string | null; decided_at: number | null; decide_reason: string | null; sent_by: string | null; sent_at: number | null;
  provider_code: string | null; closed_at: number | null; evidence: string | null; txn_ref: string; order_id: string; paid: number; refunded: number;
};
const REFUND_SQL = `SELECT r.*, p.txn_ref, p.order_id, p.amount_vnd AS paid,
  (SELECT COALESCE(SUM(d.amount_vnd), 0) FROM refund_requests d WHERE d.payment_id = r.payment_id AND d.status = 'done' AND d.id != r.id) AS refunded
  FROM refund_requests r JOIN payment_attempts p ON p.payment_id = r.payment_id`;

function windowBadge(r: RefundRaw): Badge {
  if (!r.customer_at || !r.basis_at) return {tone: 'warn', text: 'Thiếu mốc, cần rà soát'};
  return r.customer_at - r.basis_at <= WINDOW_MS ? {tone: 'ok', text: 'Trong 6 giờ'} : {tone: 'bad', text: 'Quá 6 giờ, cần rà soát'};
}
const settledUnknown = (r: RefundRaw) => r.status === 'sending' && Date.now() - (r.sent_at ?? 0) > STUCK_MS;

function toRefund(r: RefundRaw, s: Staff, names: Map<string, string>): RefundView {
  const status: RefundStatus = settledUnknown(r) ? 'unknown' : r.status;
  const mine = r.created_by === s.id || r.edited_by === s.id;
  const name = (id: string | null) => (id ? (names.get(id) ?? '(đã rời)') : null);
  const why = status === 'pending' && mine ? 'Bạn là người lập nên không duyệt được đề nghị này.'
    : status === 'pending' && !has(s, 'F06', r.amount_vnd) ? 'Cần ủy quyền duyệt hoàn còn hạn và đủ trần tiền.'
    : status === 'approved' && r.decided_by === s.id ? 'Người duyệt không tự gửi lệnh.'
    : status === 'approved' && !has(s, 'F07', r.amount_vnd) ? 'Cần ủy quyền gửi lệnh hoàn còn hạn và đủ trần tiền.' : null;
  return {
    id: r.id, ref: r.txn_ref, orderId: r.order_id, paid: r.paid, refunded: r.refunded, amount: r.amount_vnd, reason: r.reason, customerAt: r.customer_at, basisAt: r.basis_at, window: windowBadge(r),
    createdBy: name(r.created_by)!, createdAt: r.created_at, version: r.version, status, decidedBy: name(r.decided_by), decidedAt: r.decided_at, decideReason: r.decide_reason,
    dueAt: r.decided_at && ['approved', 'sending', 'sent', 'unknown'].includes(status) ? r.decided_at + DUE_MS : null,
    sentBy: name(r.sent_by), sentAt: r.sent_at, providerCode: r.provider_code, closedAt: r.closed_at, evidence: r.evidence,
    can: {
      edit: ['pending', 'returned', 'approved'].includes(status) && has(s, 'F05'),
      decide: status === 'pending' && !mine && has(s, 'F06', r.amount_vnd),
      send: status === 'approved' && r.decided_by !== s.id && has(s, 'F07', r.amount_vnd),
      confirm: (status === 'sent' || status === 'unknown') && has(s, 'F03'), why,
    },
  };
}
export async function refundViews(env: Env, s: Staff): Promise<RefundView[]> {
  const [{results}, names] = await Promise.all([
    env.DB.prepare(`${REFUND_SQL} ORDER BY r.status IN ${OPEN} DESC, r.created_at DESC LIMIT 40`).all<RefundRaw>(),
    staffNames(env),
  ]);
  return results.map(r => toRefund(r, s, names));
}
async function getRefund(c: Ctx, perm: 'F03' | 'F05' | 'F06' | 'F07', action: string): Promise<RefundRaw> {
  const id = c.req.param('id') ?? '';
  const r = await c.env.DB.prepare(`${REFUND_SQL} WHERE r.id = ?`).bind(id).first<RefundRaw>();
  await need(c, perm, action, id, r?.amount_vnd ?? 0);
  return r ?? refuse(c, perm, action, id, 'Không có đề nghị', HIDDEN, 404);
}
const answer = async (c: Ctx, id: string) => {
  const [r, names] = await Promise.all([c.env.DB.prepare(`${REFUND_SQL} WHERE r.id = ?`).bind(id).first<RefundRaw>(), staffNames(c.env)]);
  return c.json(toRefund(r!, c.get('staff'), names));
};
const CHANGED = 'Đề nghị vừa thay đổi. Tải lại rồi xem lại trước khi quyết định.';

function refundInput(b: Record<string, unknown>) {
  const amount = Number(b.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new AdminError('Số tiền hoàn không hợp lệ.');
  const reason = multiLine(b.reason, 1000);
  if (reason.length < 10) throw new AdminError('Ghi căn cứ hoàn tiền (ít nhất 10 ký tự).');
  const when = (v: unknown) => {
    if (v === null || v === undefined || v === '') return null;
    const t = Number(v);
    if (!Number.isSafeInteger(t) || t > Date.now() + 60_000 || t < Date.UTC(2026, 0, 1)) throw new AdminError('Mốc thời gian không hợp lệ.');
    return t;
  };
  return {amount, reason, customerAt: when(b.customerAt), basisAt: when(b.basisAt)};
}

/** Lap de nghi hoan; null neu khoan thu dang co de nghi mo hoac khong con gi de hoan. */
export async function proposeRefund(env: Env, s: Staff, ref: string, input: {amount: number; reason: string; customerAt: number | null; basisAt: number | null}): Promise<string | null> {
  const id = dayId('HT');
  // Chi muc duy nhat refund_requests_open chan hai de nghi mo cung luc cho mot khoan thu
  const r = await env.DB.prepare(`INSERT OR IGNORE INTO refund_requests (id, payment_id, amount_vnd, reason, customer_at, basis_at, created_by, created_at, edited_by)
    SELECT ?, p.payment_id, ?, ?, ?, ?, ?, ?, ? FROM payment_attempts p WHERE p.txn_ref = ? AND p.status IN ('PAID','REVIEW_REQUIRED','PARTIALLY_REFUNDED')
      AND ? + (SELECT COALESCE(SUM(d.amount_vnd), 0) FROM refund_requests d WHERE d.payment_id = p.payment_id AND d.status = 'done') <= p.amount_vnd`)
    .bind(id, input.amount, input.reason, input.customerAt, input.basisAt, s.id, Date.now(), s.id, ref, input.amount).run();
  return r.meta.changes === 1 ? id : null;
}

export async function createRefund(c: Ctx) {
  const b = await body(c);
  const ref = oneLine(b.ref, 80);
  await need(c, 'F05', 'Lập đề nghị hoàn', ref);
  const input = refundInput(b);
  const [p] = await paymentRows(c.env, 'p.txn_ref = ?', [ref]);
  if (!p) return refuse(c, 'F05', 'Lập đề nghị hoàn', ref, 'Không có giao dịch', HIDDEN, 404);
  if (input.amount > p.refundable) throw new AdminError(p.refundable ? `Chỉ còn hoàn được tối đa ${p.refundable.toLocaleString('vi-VN')}₫.` : 'Giao dịch này không còn khoản nào để hoàn, hoặc đang có đề nghị mở.', 409);
  const id = await proposeRefund(c.env, c.get('staff'), ref, input);
  if (!id) throw new AdminError('Giao dịch này vừa có đề nghị hoàn khác.', 409);
  await audit(c, {perm: 'F05', action: `Lập đề nghị hoàn ${id}`, target: ref});
  return answer(c, id);
}

export async function editRefund(c: Ctx) {
  const r = await getRefund(c, 'F05', 'Sửa đề nghị hoàn');
  const b = await body(c);
  const input = refundInput(b);
  if (input.amount + r.refunded > r.paid) throw new AdminError('Vượt số tiền còn có thể hoàn.', 409);
  // Sua xong thi phe duyet cu mat hieu luc, phai duyet lai
  const u = await c.env.DB.prepare(`UPDATE refund_requests SET amount_vnd = ?, reason = ?, customer_at = ?, basis_at = ?, edited_by = ?, version = version + 1, status = 'pending', decided_by = NULL, decided_at = NULL
    WHERE id = ? AND version = ? AND status IN ('pending','returned','approved')`)
    .bind(input.amount, input.reason, input.customerAt, input.basisAt, c.get('staff').id, r.id, Number(b.version)).run();
  if (u.meta.changes !== 1) throw new AdminError(CHANGED, 409);
  await audit(c, {perm: 'F05', action: 'Sửa đề nghị hoàn, chờ duyệt lại', target: r.id});
  return answer(c, r.id);
}

export async function decideRefund(c: Ctx) {
  const r = await getRefund(c, 'F06', 'Duyệt hoàn');
  const s = c.get('staff');
  if (r.created_by === s.id || r.edited_by === s.id) return refuse(c, 'F06', 'Duyệt hoàn', r.id, 'Người lập tự duyệt', 'Người lập không được duyệt đề nghị của mình.');
  const b = await body(c);
  const next = ({approve: 'approved', return: 'returned', reject: 'rejected'} as Record<string, RefundStatus>)[String(b.decision)];
  if (!next) throw new AdminError('Chọn duyệt, trả lại hoặc từ chối.');
  const reason = multiLine(b.reason, 500);
  if (next !== 'approved' && reason.length < 5) throw new AdminError('Ghi lý do khi trả lại hoặc từ chối.');
  const u = await c.env.DB.prepare(`UPDATE refund_requests SET status = ?, decided_by = ?, decided_at = ?, decide_reason = ? WHERE id = ? AND status = 'pending' AND version = ? AND created_by != ? AND edited_by != ?`)
    .bind(next, s.id, Date.now(), reason || null, r.id, Number(b.version), s.id, s.id).run();
  if (u.meta.changes !== 1) throw new AdminError(CHANGED, 409);
  await audit(c, {perm: 'F06', action: `${REFUND_LABEL[next].text} đề nghị hoàn`, target: r.id});
  return answer(c, r.id);
}

/** Ma VNPAY tu choi chac chan (lenh khong duoc nhan). Con lai khong ket luan. */
const REFUSED = new Set(['02', '03', '91', '95', '97']);

export async function sendRefund(c: Ctx) {
  const r = await getRefund(c, 'F07', 'Gửi lệnh hoàn');
  const s = c.get('staff');
  if (r.decided_by === s.id) return refuse(c, 'F07', 'Gửi lệnh hoàn', r.id, 'Người duyệt tự gửi lệnh', 'Người duyệt không tự gửi lệnh.');
  const attempt = await findPayment(c.env.DB, r.txn_ref);
  if (!attempt || !['PAID', 'REVIEW_REQUIRED', 'PARTIALLY_REFUNDED'].includes(attempt.status)) throw new AdminError('Trạng thái khoản thu đã đổi, không gửi lệnh được.', 409);
  if (isSimulated(attempt.provider_transaction_no)) throw new AdminError(SIM_REFUSE, 409);
  const {config, queryUrl} = gateway(c.env, attempt.tmn_code);
  const now = Date.now();
  // Giu cho truoc khi goi cong: hai nguoi bam cung luc chi mot lenh duoc gui
  const lock = await c.env.DB.prepare("UPDATE refund_requests SET status = 'sending', sent_by = ?, sent_at = ?, prev_status = ? WHERE id = ? AND status = 'approved' AND version = ? AND decided_by != ?")
    .bind(s.id, now, attempt.status, r.id, r.version, s.id).run();
  if (lock.meta.changes !== 1) throw new AdminError(CHANGED, 409);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE payment_attempts SET status = 'REFUND_PENDING' WHERE payment_id = ?").bind(r.payment_id),
    auditStmt(c.env, s, {perm: 'F07', action: 'Gửi lệnh hoàn', target: r.id}),
  ]);
  const created = await c.env.DB.prepare('SELECT created_at FROM payment_attempts WHERE payment_id = ?').bind(r.payment_id).first<{created_at: number}>();
  const type = r.amount_vnd === r.paid ? '02' as const : '03' as const;
  const args = {txnRef: r.txn_ref, amountVnd: r.amount_vnd, transactionType: type, transactionDate: formatVnpayDate(new Date(created!.created_at)), createBy: s.id, orderInfo: `Refund ${r.id}`};
  const res = await refundVnpayTransaction(config, queryUrl, {...args, ipAddress: ip(c), transactionNo: attempt.provider_transaction_no ?? undefined});
  await logVnpay(c.env.DB, {direction: 'out', endpoint: 'refund', txnRef: r.txn_ref, request: JSON.stringify({...args, requestId: res.requestId}), httpStatus: res.httpStatus, response: JSON.stringify(res.body)});
  const code = String(res.body.vnp_ResponseCode ?? '');
  const next: RefundStatus = res.signatureValid && code === '00' ? 'sent' : res.signatureValid && REFUSED.has(code) ? 'failed' : 'unknown';
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE refund_requests SET status = ?, provider_code = ?, closed_at = ? WHERE id = ? AND status = 'sending'").bind(next, code || String(res.httpStatus), next === 'failed' ? Date.now() : null, r.id),
    ...(next === 'failed' ? [c.env.DB.prepare("UPDATE payment_attempts SET status = ? WHERE payment_id = ? AND status = 'REFUND_PENDING'").bind(attempt.status, r.payment_id)] : []),
    c.env.DB.prepare('INSERT INTO payment_audit_logs(audit_id, actor, action, payment_id, created_at, safe_metadata) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), s.id, 'REFUND', r.payment_id, Date.now(), JSON.stringify({request: r.id, requestId: res.requestId, httpStatus: res.httpStatus, signatureValid: res.signatureValid, type, amountVnd: r.amount_vnd, code, next})),
  ]);
  return answer(c, r.id);
}

/** Dong de nghi khi co bang chung: sao ke, ma tham chieu, hoac ket qua tra soat. */
export async function confirmRefund(c: Ctx) {
  const r = await getRefund(c, 'F03', 'Ghi kết quả hoàn');
  if (!['sent', 'unknown'].includes(r.status) && !settledUnknown(r)) throw new AdminError(CHANGED, 409);
  const b = await body(c);
  const done = b.outcome === 'done';
  if (!done && b.outcome !== 'failed') throw new AdminError('Chọn đã hoàn hoặc không thành công.');
  const evidence = multiLine(b.evidence, 500);
  if (evidence.length < 5) throw new AdminError('Ghi bằng chứng: mã tham chiếu, sao kê hoặc kết quả tra soát.');
  const s = c.get('staff');
  const now = Date.now();
  const [u] = await c.env.DB.batch([
    c.env.DB.prepare('UPDATE refund_requests SET status = ?, closed_by = ?, closed_at = ?, evidence = ? WHERE id = ? AND status = ?').bind(done ? 'done' : 'failed', s.id, now, evidence, r.id, r.status),
    // Tinh lai tu so cac khoan da hoan, chi khi dung lan ghi nay
    c.env.DB.prepare(`UPDATE payment_attempts SET status = CASE WHEN ? = 0 THEN (SELECT COALESCE(prev_status, 'PAID') FROM refund_requests WHERE id = ?)
        WHEN (SELECT SUM(amount_vnd) FROM refund_requests WHERE payment_id = payment_attempts.payment_id AND status = 'done') >= amount_vnd THEN 'REFUNDED' ELSE 'PARTIALLY_REFUNDED' END
      WHERE payment_id = ? AND status = 'REFUND_PENDING' AND EXISTS (SELECT 1 FROM refund_requests WHERE id = ? AND status = ?)`).bind(done ? 1 : 0, r.id, r.payment_id, r.id, done ? 'done' : 'failed'),
  ]);
  if (u.meta.changes !== 1) throw new AdminError(CHANGED, 409);
  await audit(c, {perm: 'F03', action: done ? 'Xác nhận đã hoàn' : 'Ghi nhận hoàn không thành công', target: r.id});
  return answer(c, r.id);
}
