// Don hang trong admin. Khong tra cau chuyen, loi bai, ten bai, prompt, owner token hay link chia se.
import type {Badge, OrderDetail, OrderListRow, PaymentRow} from '../../shared/admin';
import type {Answers, Take} from '../../shared/catalog';
import {mockLogin} from './access';
import {MAX_REGENS} from '../../shared/catalog';
import {deliverReadyEmail, getRow, type Env, type OrderRow, sentTake} from '../pipeline';
import {AdminError, audit, body, type Ctx, has, HIDDEN, maskEmail, need, oneLine, refuse, type Staff, staffNames, staffOf} from './guard';
import {claimBadge} from './claims';
import {PRODUCT_LABEL, paymentRows} from './payments';

/** Khoan thu con hieu luc (chua hoan het). */
export const LIVE = "('PAID','PARTIALLY_REFUNDED')";
const HAS_PAID = `EXISTS (SELECT 1 FROM payment_attempts p WHERE p.order_id = o.id AND p.status IN ${LIVE})`;
const MISSING = `EXISTS (SELECT 1 FROM payment_attempts p JOIN payment_items_all i ON i.payment_id = p.payment_id
  LEFT JOIN entitlements_all e ON e.order_id = p.order_id AND e.product_id = i.product_id WHERE p.order_id = o.id AND p.status IN ${LIVE} AND e.order_id IS NULL)`;
const ACOUSTIC_OPEN = `(EXISTS (SELECT 1 FROM entitlements_all e WHERE e.order_id = o.id AND e.product_id = 'acoustic') AND COALESCE(json_extract(o.acoustic, '$.status'), '') != 'ready')`;
/** Da thu tien nhung chua giao du: thieu quyen, bai chua xong, hoac ban acoustic chua co. Luot khach chua dung khong tinh la loi giao. */
export const UNDELIVERED = `(o.stage != 'deleted' AND ${HAS_PAID} AND (o.stage != 'ready' OR ${MISSING} OR ${ACOUSTIC_OPEN}))`;
export const MAKING = "o.stage IN ('lyrics','producer','voice')";
export const FAILED = "(o.stage = 'failed' AND o.replaced_by IS NULL)";

const FILTERS: Record<string, string> = {
  all: "o.stage != 'deleted'",
  undelivered: UNDELIVERED,
  making: MAKING,
  failed: FAILED,
  delivered: `(${HAS_PAID} AND NOT ${UNDELIVERED})`,
};
const PAGE = 20;

/** Dieu kien "don trong pham vi cua toi", dung cho ca danh sach va mo chi tiet. */
function scopeSql(s: Staff): {sql: string; args: string[]} {
  if (s.role === 'QV' || s.role === 'AD') return {sql: '1', args: []};
  if (s.role === 'VH') return {sql: 'o.id IN (SELECT order_id FROM order_assignments WHERE staff_id = ?)', args: [s.id]};
  if (s.role === 'CS') return {sql: "o.id IN (SELECT order_id FROM claims WHERE assignee = ? AND status != 'closed' AND team = 'CS')", args: [s.id]};
  if (s.role === 'TC') return {sql: 'o.id IN (SELECT order_id FROM payment_attempts)', args: []};
  return {sql: '0', args: []};
}

/** Loi ky thuat quy ve nhom: chuoi loi goc cua nha cung cap co the lap lai noi dung khach. */
export function errorClass(e: string | null): string {
  if (!e) return 'lỗi không rõ';
  if (/hết tiền|insufficient balance|balance is insufficient/i.test(e)) return 'hết tiền ví RunningHub';
  if (/^Nội dung chưa phù hợp/.test(e)) return 'nội dung bị chặn';
  if (/^Không đọc được lời|JSON/.test(e)) return 'không đọc được lời';
  if (/quá \d+ phút|không phản hồi|timeout/i.test(e)) return 'nhà cung cấp quá giờ';
  if (/^Viết lời/.test(e)) return 'lỗi viết lời';
  if (/^Suno/.test(e)) return 'lỗi Suno';
  const http = /\b([45]\d\d)\b/.exec(e);
  return http ? `lỗi nhà cung cấp ${http[1]}` : 'lỗi khác';
}

type Raw = {
  id: string; created_at: number; stage: string; error: string | null; owner_email: string | null; unlocked_at: number | null;
  ac: string | null; paid_at: number | null; pays: string | null; ents: string | null; bought: string | null; undelivered: number; missing: number; assignee: string | null;
};
const COLS = `o.id, o.created_at, o.stage, o.error, o.owner_email, o.unlocked_at, json_extract(o.acoustic, '$.status') AS ac,
  (SELECT MIN(p.paid_at) FROM payment_attempts p WHERE p.order_id = o.id AND p.status IN ${LIVE}) AS paid_at,
  (SELECT group_concat(p.status) FROM payment_attempts p WHERE p.order_id = o.id) AS pays,
  (SELECT group_concat(e.product_id) FROM entitlements_all e WHERE e.order_id = o.id) AS ents,
  (SELECT group_concat(DISTINCT i.product_id) FROM payment_attempts p JOIN payment_items_all i ON i.payment_id = p.payment_id WHERE p.order_id = o.id AND p.paid_at IS NOT NULL) AS bought,
  ${UNDELIVERED} AS undelivered, ${MISSING} AS missing,
  (SELECT s.name FROM order_assignments a JOIN staff s ON s.id = a.staff_id WHERE a.order_id = o.id) AS assignee`;

function payBadge(r: Raw): Badge {
  const st = r.pays?.split(',') ?? [];
  const live = st.filter(x => x === 'PAID' || x === 'PARTIALLY_REFUNDED').length;
  if (st.includes('REVIEW_REQUIRED')) return {tone: 'bad', text: 'Cần đối soát'};
  if (st.includes('REFUND_PENDING')) return {tone: 'warn', text: 'Đang hoàn'};
  if (live) return {tone: 'ok', text: 'Đã thu'};
  if (st.includes('REFUNDED')) return {tone: 'none', text: 'Đã hoàn'};
  if (st.some(x => x === 'PENDING' || x === 'CREATED')) return {tone: 'warn', text: 'Chờ cổng'};
  if (st.length) return {tone: 'none', text: 'Chưa thu được'};
  return r.unlocked_at ? {tone: 'none', text: 'Mở khoá trước khi có cổng'} : {tone: 'none', text: 'Chưa trả'};
}
function makeBadge(r: Raw): Badge {
  if (r.stage === 'failed') return {tone: 'bad', text: errorClass(r.error)};
  if (r.stage === 'ready') return {tone: 'ok', text: 'Xong'};
  return {tone: 'info', text: ({lyrics: 'Đang viết lời', producer: 'Đang thu', voice: 'Đang đổi giọng', deleted: 'Khách đã xoá'} as Record<string, string>)[r.stage] ?? r.stage};
}
function deliverBadge(r: Raw): Badge {
  if (r.stage === 'deleted') return {tone: 'none', text: 'Khách đã xoá'};
  if (r.undelivered) {
    if (r.missing) return {tone: 'bad', text: 'Đã trả, thiếu quyền'};
    if (r.stage !== 'ready') return {tone: 'bad', text: 'Đã trả, chưa có bài'};
    return r.ac === 'running' ? {tone: 'warn', text: 'Đang thu acoustic'} : {tone: 'bad', text: r.ac === 'failed' ? 'Acoustic lỗi' : 'Chưa thu acoustic'};
  }
  return r.paid_at ? {tone: 'ok', text: 'Giao đủ'} : {tone: 'none', text: 'Chưa mua'};
}
const labels = (s: string | null) => { const own = s?.split(',') ?? []; return Object.keys(PRODUCT_LABEL).filter(p => own.includes(p)).map(p => PRODUCT_LABEL[p]); };
function toRow(r: Raw, s: Staff): OrderListRow {
  return {
    id: r.id, createdAt: r.created_at, customer: r.owner_email ? maskEmail(r.owner_email) : '(chưa có tài khoản)', products: labels(r.bought ?? r.ents),
    pay: payBadge(r), make: s.role === 'TC' ? null : makeBadge(r), deliver: deliverBadge(r), waitingSince: r.undelivered ? r.paid_at : null, assignee: r.assignee,
  };
}

export async function listOrders(c: Ctx) {
  await need(c, 'O02', 'Xem danh sách đơn');
  const s = c.get('staff');
  const scope = scopeSql(s);
  const q = oneLine(c.req.query('q'), 80);
  // Tim dung ma; khong tim theo email, khong goi y
  const where = q ? '(o.id = ? OR o.id IN (SELECT order_id FROM payment_attempts WHERE txn_ref = ?))' : (FILTERS[c.req.query('f') ?? 'all'] ?? FILTERS.all);
  const product = c.req.query('p') ?? '';
  const pay = c.req.query('pay') ?? '';
  const more = [
    ...(Object.hasOwn(PRODUCT_LABEL, product) ? [{sql: ' AND EXISTS (SELECT 1 FROM payment_attempts p JOIN payment_items_all i ON i.payment_id = p.payment_id WHERE p.order_id = o.id AND p.paid_at IS NOT NULL AND i.product_id = ?)', v: product}] : []),
    ...(/^[A-Z_]{4,20}$/.test(pay) ? [{sql: ' AND EXISTS (SELECT 1 FROM payment_attempts p WHERE p.order_id = o.id AND p.status = ?)', v: pay}] : []),
  ];
  const cond = `${scope.sql} AND ${where}${more.map(m => m.sql).join('')}`;
  const args = [...scope.args, ...(q ? [q, q] : []), ...more.map(m => m.v)];
  const page = Math.max(0, Math.min(5000, Number(c.req.query('page')) || 0));
  const order = c.req.query('f') === 'undelivered' && !q ? 'paid_at ASC' : 'o.created_at DESC';
  const [rows, count] = await Promise.all([
    c.env.DB.prepare(`SELECT ${COLS} FROM orders o WHERE ${cond} ORDER BY ${order} LIMIT ${PAGE} OFFSET ?`).bind(...args, page * PAGE).all<Raw>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM orders o WHERE ${cond}`).bind(...args).first<{n: number}>(),
  ]);
  return c.json({rows: rows.results.map(r => toRow(r, s)), total: count?.n ?? 0, page, pageSize: PAGE});
}

async function scoped(c: Ctx, perm: 'O02' | 'O03' | 'O09', action: string): Promise<Raw> {
  const id = c.req.param('id') ?? '';
  await need(c, perm, action, id);
  const scope = scopeSql(c.get('staff'));
  const r = await c.env.DB.prepare(`SELECT ${COLS} FROM orders o WHERE o.id = ? AND ${scope.sql}`).bind(id, ...scope.args).first<Raw>();
  return r ?? refuse(c, perm, action, id, 'Không có hoặc ngoài phạm vi', HIDDEN, 404);
}

const parse = <T,>(s: string | null | undefined, fallback: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
};

export async function orderDetail(c: Ctx) {
  const raw = await scoped(c, 'O02', 'Mở chi tiết đơn');
  await audit(c, {perm: 'O02', action: 'Mở chi tiết đơn', target: raw.id});
  return c.json(await buildDetail(c, raw));
}

async function buildDetail(c: Ctx, raw: Raw): Promise<OrderDetail> {
  const s = c.get('staff');
  const env = c.env;
  const finance = s.role === 'TC';
  const row = (await getRow(env, raw.id))!;
  const [pays, ents, claims, trail, terms, asg, mailTo] = await Promise.all([
    paymentRows(env, 'p.order_id = ?', [raw.id]),
    env.DB.prepare('SELECT product_id, granted_at FROM entitlements_all WHERE order_id = ?').bind(raw.id).all<{product_id: string; granted_at: number}>(),
    env.DB.prepare('SELECT id, issue, status, waiting_on, assignee FROM claims WHERE order_id = ? ORDER BY created_at DESC LIMIT 20').bind(raw.id).all<{id: string; issue: string; status: string; waiting_on: string | null; assignee: string | null}>(),
    env.DB.prepare("SELECT at, staff_name, role, action FROM staff_audit WHERE target = ? AND result = 'allow' AND perm IN ('O03','O09') ORDER BY at DESC LIMIT 30").bind(raw.id).all<{at: number; staff_name: string; role: string; action: string}>(),
    row.owner_email ? env.DB.prepare('SELECT terms_version FROM users WHERE email = ?').bind(row.owner_email).first<{terms_version: string | null}>() : null,
    env.DB.prepare('SELECT note FROM order_assignments WHERE order_id = ?').bind(raw.id).first<{note: string | null}>(),
    has(s, 'O09') ? Promise.resolve(verifiedAddress(row)) : null,
  ]);
  const owned = new Map(ents.results.map(e => [e.product_id, e.granted_at]));
  const own = (p: string) => owned.has(p);
  const missing = [...new Set(pays.flatMap(p => p.missing))];
  const got = pays.filter(p => p.paidAt).reduce((n, p) => n + p.amount, 0);
  const refundState = await env.DB.prepare('SELECT r.status FROM refund_requests r JOIN payment_attempts p ON p.payment_id = r.payment_id WHERE p.order_id = ? ORDER BY r.created_at DESC LIMIT 1').bind(raw.id).first<{status: string}>();
  const refundText: Record<string, string> = {pending: 'Chờ duyệt', returned: 'Đang bổ sung', approved: 'Đã duyệt', sending: 'Đang gửi lệnh', sent: 'Đã gửi lệnh', unknown: 'Cần đối soát', done: 'Đã hoàn', failed: 'Thất bại', rejected: 'Đã từ chối'};

  const takes = parse<(Take & {round?: number})[]>(row.takes, []);
  const sent = row.unlocked_at ? sentTake(row) : null;
  const owns = (p: string, yes: boolean): Badge => (own(p) || yes ? {tone: 'ok', text: 'Đã mở'} : missing.includes(PRODUCT_LABEL[p]) ? {tone: 'bad', text: 'Thiếu quyền'} : {tone: 'none', text: 'Chưa mua'});
  const regens = parse<{status: string}[]>(row.regens, []);
  const versions = finance ? [] : takes.map((t, i) => ({
    name: `Lượt ${(t.round ?? 0) + 1} · bản ${i + 1}`,
    sent: sent === String(i),
    cells: [owns('song', !!row.unlocked_at), owns('download', !!row.dl_paid), owns('karaoke', !!row.karaoke_paid)],
  }));
  if (!finance && (own('acoustic') || raw.ac || missing.includes(PRODUCT_LABEL.acoustic))) {
    const ac: Badge = raw.ac === 'ready' ? {tone: 'ok', text: 'Đủ'} : raw.ac === 'running' ? {tone: 'info', text: 'Đang thu'} : raw.ac === 'failed' ? {tone: 'bad', text: 'Lỗi'} : {tone: 'bad', text: 'Chưa thu'};
    versions.push({name: 'Bản acoustic', sent: sent === 'acoustic', cells: [ac, own('download') || row.dl_paid ? ac : {tone: 'none', text: 'Chưa mua'}, {tone: 'none', text: '—'}]});
  }

  const tl: OrderDetail['timeline'] = [{at: row.created_at, kind: 'sys', text: 'Đơn được tạo', who: 'Hệ thống'}];
  if (!finance && row.ready_at) tl.push({at: row.ready_at, kind: 'sys', text: `${takes.filter(t => !t.round).length || 2} bản đầu sẵn sàng`, who: 'Hệ thống'});
  if (!finance && row.stage === 'failed') tl.push({at: row.updated_at, kind: 'err', text: `Tạo bài lỗi: ${errorClass(row.error)}`, who: 'Hệ thống'});
  for (const p of pays) {
    tl.push({at: p.createdAt, kind: 'pay', text: `Tạo lượt thanh toán ${p.amount.toLocaleString('vi-VN')}₫`, who: 'Khách'});
    if (p.paidAt) tl.push({at: p.paidAt, kind: 'pay', text: `VNPAY xác nhận ${p.amount.toLocaleString('vi-VN')}₫`, who: 'Đối tác · VNPAY'});
  }
  for (const e of ents.results) tl.push({at: e.granted_at, kind: 'sys', text: `Cấp quyền: ${PRODUCT_LABEL[e.product_id] ?? e.product_id}`, who: 'Hệ thống'});
  if (!finance && row.email_sent_at) tl.push({at: row.email_sent_at, kind: 'sys', text: 'Đã gửi email "bài hát đã xong"', who: 'Hệ thống'});
  if (!finance && row.email_status === 'failed') tl.push({at: row.updated_at, kind: 'err', text: 'Gửi email giao bài thất bại', who: 'Hệ thống'});
  for (const a of trail.results) tl.push({at: a.at, kind: 'staff', text: a.action, who: `${a.role} · ${a.staff_name}`});
  tl.sort((a, b) => a.at - b.at);

  const emailText: Record<string, string> = {sent: 'Đã gửi', pending: 'Chờ gửi', sending: 'Đang gửi', failed: 'Gửi lỗi', unconfigured: 'Chưa cấu hình gửi email', skipped: 'Không gửi'};
  const facts: [string, string][] = [['Khách', raw.owner_email ? `${maskEmail(raw.owner_email)} · đã xác minh` : 'Chưa có tài khoản']];
  if (!finance) facts.push(['Kiểu tạo', parse<Partial<Answers>>(row.answers, {}).lyricsMode === 'own' ? 'Lời của khách' : 'Kể chuyện'], ['Email giao bài', emailText[row.email_status] ?? row.email_status]);
  if (terms?.terms_version) facts.push(['Điều khoản đã đồng ý', terms.terms_version]);
  facts.push(['Người phụ trách', raw.assignee ? `${raw.assignee}${asg?.note ? ` · ${asg.note}` : ''}` : 'Chưa phân công'], ['Nội dung bài', 'Không hiển thị trong Admin']);

  return {
    ...toRow(raw, s),
    states: [
      {label: 'Đơn', value: raw.stage === 'deleted' ? 'Khách đã xoá nội dung' : toRow(raw, s).products.join(' + ') || 'Chưa mua gói nào', tone: 'none'},
      {label: 'Thanh toán', value: got ? `Đã thu ${got.toLocaleString('vi-VN')}₫` : payBadge(raw).text, tone: payBadge(raw).tone},
      {label: 'Quyền lợi', value: missing.length ? `Thiếu: ${missing.join(', ')}` : owned.size || row.unlocked_at ? 'Đã cấp đủ' : 'Chưa cấp', tone: missing.length ? 'bad' : owned.size ? 'ok' : 'none'},
      {label: 'Hoàn', value: refundState ? (refundText[refundState.status] ?? refundState.status) : 'Chưa có yêu cầu', tone: 'none'},
    ],
    facts, versions, regensUsed: regens.filter(r => r.status !== 'failed').length, regensMax: MAX_REGENS, payments: pays as PaymentRow[], timeline: tl,
    claims: claims.results.map(k => ({id: k.id, issue: k.issue, status: claimBadge(k)})),
    can: {assign: has(s, 'O03'), resend: !!mailTo && row.stage === 'ready'},
    staff: has(s, 'O03') ? await staffOf(env, ['VH']) : [],
  };
}

/** Chi gui lai toi dia chi trong tai khoan da xac minh; don cu co email go tay khac tai khoan thi khong gui. */
function verifiedAddress(row: OrderRow): string | null {
  const typed = (parse<Partial<Answers>>(row.answers, {}).email ?? '').trim().toLowerCase();
  return row.owner_email && (!typed || typed === row.owner_email) ? row.owner_email : null;
}

export async function assignOrder(c: Ctx) {
  const raw = await scoped(c, 'O03', 'Phân công đơn');
  const b = await body(c);
  const who = (await staffOf(c.env, ['VH'])).find(x => x.id === b.staffId);
  if (!who) throw new AdminError('Chọn nhân viên vận hành đang hoạt động.');
  await audit(c, {perm: 'O03', action: `Giao cho ${who.name}`, target: raw.id});
  await c.env.DB.prepare(`INSERT INTO order_assignments (order_id, staff_id, assigned_by, assigned_at, note) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(order_id) DO UPDATE SET staff_id = excluded.staff_id, assigned_by = excluded.assigned_by, assigned_at = excluded.assigned_at, note = excluded.note`)
    .bind(raw.id, who.id, c.get('staff').id, Date.now(), oneLine(b.note, 200) || null).run();
  return c.json(await buildDetail(c, {...raw, assignee: who.name}));
}

const RESEND_GAP_MS = 10 * 60_000;
export async function resendEmail(c: Ctx) {
  const raw = await scoped(c, 'O09', 'Gửi lại email giao');
  if (mockLogin(c.env)) throw new AdminError('Bản thử không gửi email cho khách.', 409);
  const row = (await getRow(c.env, raw.id))!;
  if (row.stage !== 'ready') throw new AdminError('Bài chưa xong nên chưa có email để gửi.', 409);
  if (!verifiedAddress(row)) throw new AdminError('Đơn này không có email đã xác minh.', 409);
  const now = Date.now();
  // Ghi co dieu kien: bam hai lan chi gui mot
  const r = await c.env.DB.prepare(`UPDATE orders SET email_status = 'pending', email_attempts = 0, email_error = NULL, email_next_attempt_at = 0, email_busy_until = NULL
    WHERE id = ? AND (email_sent_at IS NULL OR email_sent_at < ?) AND (email_busy_until IS NULL OR email_busy_until < ?)
      AND NOT EXISTS (SELECT 1 FROM staff_audit WHERE target = ? AND perm = 'O09' AND result = 'allow' AND at > ?)`)
    .bind(raw.id, now - RESEND_GAP_MS, now, raw.id, now - RESEND_GAP_MS).run();
  if (r.meta.changes !== 1) throw new AdminError('Email vừa được gửi. Mỗi đơn gửi lại cách nhau ít nhất 10 phút.', 429);
  await audit(c, {perm: 'O09', action: 'Gửi lại email giao', target: raw.id});
  await deliverReadyEmail(c.env, raw.id);
  return c.json(await buildDetail(c, raw));
}

export async function undeliveredRows(env: Env, limit: number, staffId?: string) {
  const mine = staffId ? 'AND o.id IN (SELECT order_id FROM order_assignments WHERE staff_id = ?)' : '';
  const {results} = await env.DB.prepare(`SELECT ${COLS} FROM orders o WHERE ${UNDELIVERED} ${mine} ORDER BY paid_at LIMIT ${limit}`).bind(...(staffId ? [staffId] : [])).all<Raw>();
  return results.map(r => ({id: r.id, text: deliverBadge(r).text, at: r.paid_at ?? r.created_at, assignee: r.assignee, tone: deliverBadge(r).tone}));
}
