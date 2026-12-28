// Don hang trong admin. Khong tra loi bai, ten bai, prompt, owner token hay link chia se. Cau chuyen va ten nguoi nhan chi mo qua revealOrder, co nhat ky.
import {type Badge, DUE_MIN, type GiftId, GIFTS, KIND, type OrderDetail, type OrderList, type OrderListRow, type PaymentRow} from '../../shared/admin';
import {type Answers, GENRES, occLabel, PRICES, type Take, VOICES} from '../../shared/catalog';
import {STUDIO_STYLES, STUDIO_VOICES} from '../../shared/studio';
import {mockLogin} from './access';
import {anyRow, cancelOrder, deliverReadyEmail, fulfillAcoustic, getRow, type Env, MAX_RERUNS, type OrderRow, regensMax, rerunOrder, sentTake} from '../pipeline';
import {grantGifts, ownedProducts} from '../paymentRepository';
import {sendVideoReady} from '../slideshow';
import {AdminError, audit, body, type Ctx, csv, has, HIDDEN, maskEmail, need, oneLine, refuse, type Staff, staffOf, vnTime} from './guard';
import {claimBadge} from './claims';
import {MAIL_STUCK, mailIssue, mailNote} from './mail';
import {songInfo} from './trash';
import {PRODUCT_LABEL, paymentRows, proposeRefund} from './payments';

/** Khoan thu con hieu luc (chua hoan het). */
export const LIVE = "('PAID','PARTIALLY_REFUNDED')";
const HAS_PAID = `EXISTS (SELECT 1 FROM payment_attempts p WHERE p.order_id = o.id AND p.status IN ${LIVE})`;
const MISSING = `EXISTS (SELECT 1 FROM payment_attempts p JOIN payment_items_all i ON i.payment_id = p.payment_id
  LEFT JOIN entitlements_all e ON e.order_id = p.order_id AND e.product_id = i.product_id WHERE p.order_id = o.id AND p.status IN ${LIVE} AND e.order_id IS NULL)`;
const ACOUSTIC_OPEN = `(EXISTS (SELECT 1 FROM entitlements_all e WHERE e.order_id = o.id AND e.product_id = 'acoustic') AND COALESCE(json_extract(o.acoustic, '$.status'), '') != 'ready')`;
/** Da thu tien nhung chua giao du: thieu quyen, bai chua xong, hoac ban acoustic chua co. Luot khach chua dung khong tinh la loi giao. */
export const UNDELIVERED = `(o.stage != 'deleted' AND ${HAS_PAID} AND (o.stage != 'ready' OR ${MISSING} OR ${ACOUSTIC_OPEN}))`;
export const MAKING = "o.stage IN ('lyrics','producer','voice')";
/** Don da huy khong con la loi can xu ly. */
export const FAILED = "(o.stage = 'failed' AND o.replaced_by IS NULL AND o.cancelled_at IS NULL)";
const bought = (list: string) => `EXISTS (SELECT 1 FROM payment_attempts p JOIN payment_items_all i ON i.payment_id = p.payment_id WHERE p.order_id = o.id AND p.paid_at IS NOT NULL AND i.product_id IN (${list}))`;
export const IS_VIDEO = bought("'sing','slideshow'");
const SING_STAGE = "json_extract(o.sing_video, '$.shoot.stage')";
/** Video ban hat da bat dau quay ma chua co ban nao giao duoc. */
const SING_OPEN = `(COALESCE(${SING_STAGE}, 'ready') != 'ready' AND json_extract(o.sing_video, '$.file') IS NULL)`;
export const SING_FAILED = `(${SING_OPEN} AND ${SING_STAGE} = 'failed')`;
export const SING_HELD = `(${SING_STAGE} = 'review')`;
/** Dang co viec chay: viet loi, tao nhac, thu acoustic, quay video (ke ca cho duyet). */
export const WORKING = `(${MAKING} OR (o.stage = 'ready' AND (json_extract(o.acoustic, '$.status') = 'running' OR COALESCE(${SING_STAGE}, 'ready') NOT IN ('ready','failed'))))`;
const BROKEN = `(${FAILED} OR (o.stage = 'ready' AND ${SING_FAILED}))`;
const NEVER = 9000000000000000;
/** Han som nhat trong cac viec dang do; NULL: khong con gi phai giao. */
export const DUE = `NULLIF(MIN(
  CASE WHEN ${MAKING} OR (${FAILED} AND ${HAS_PAID}) THEN o.created_at + ${DUE_MIN.song * 60_000} ELSE ${NEVER} END,
  CASE WHEN o.stage = 'ready' AND ${ACOUSTIC_OPEN} THEN (SELECT e.granted_at FROM entitlements_all e WHERE e.order_id = o.id AND e.product_id = 'acoustic') + ${DUE_MIN.song * 60_000} ELSE ${NEVER} END,
  CASE WHEN o.stage = 'ready' AND ${SING_OPEN} THEN json_extract(o.sing_video, '$.shoot.startedAt') + ${DUE_MIN.sing * 60_000} ELSE ${NEVER} END), ${NEVER})`;

const FILTERS: Record<string, string> = {
  all: "o.stage != 'deleted'",
  undelivered: UNDELIVERED,
  making: WORKING,
  failed: BROKEN,
  mail: MAIL_STUCK,
  cancelled: "(o.cancelled_at IS NOT NULL AND o.stage != 'deleted')",
  redo: "(o.redo_at IS NOT NULL AND o.stage != 'deleted')",
  delivered: `(${HAS_PAID} AND NOT ${UNDELIVERED})`,
};
const PAGE = 20;

/** Dieu kien "don trong pham vi cua toi", dung cho ca danh sach va mo chi tiet. */
export const seesAll = (s: Staff) => s.role === 'AD' || s.role === 'QV' || s.role === 'DH';
export function scopeSql(s: Staff): {sql: string; args: string[]} {
  if (seesAll(s)) return {sql: '1', args: []};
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

export type Raw = {
  id: string; created_at: number; stage: string; error: string | null; owner_email: string | null; unlocked_at: number | null;
  ac: string | null; paid_at: number | null; pays: string | null; ents: string | null; bought: string | null; undelivered: number; missing: number; assignee: string | null;
  video: number; due: number | null; sing: string | null; sing_file: number; paid_vnd: number;
  cancelled_at: number | null; cancel_reason: string | null; redo_at: number | null; redo_note: string | null; replaced_by: string | null; reruns: number; rerun_at: number | null; bonus_regens: number; trashed: number; email_status: string; email_error: string | null;
};
export const COLS = `o.id, o.created_at, o.stage, o.error, o.owner_email, o.unlocked_at, o.cancelled_at, o.cancel_reason, o.redo_at, o.redo_note, o.replaced_by, o.reruns, o.rerun_at, o.bonus_regens, o.email_status, o.email_error, EXISTS (SELECT 1 FROM trash t WHERE t.order_id = o.id AND t.what = 'all' AND t.restored_at IS NULL) AS trashed, json_extract(o.acoustic, '$.status') AS ac,
  (SELECT MIN(p.paid_at) FROM payment_attempts p WHERE p.order_id = o.id AND p.status IN ${LIVE}) AS paid_at,
  (SELECT group_concat(p.status) FROM payment_attempts p WHERE p.order_id = o.id) AS pays,
  (SELECT group_concat(e.product_id) FROM entitlements_all e WHERE e.order_id = o.id AND e.payment_id != 'gift') AS ents,
  (SELECT group_concat(DISTINCT i.product_id) FROM payment_attempts p JOIN payment_items_all i ON i.payment_id = p.payment_id WHERE p.order_id = o.id AND p.paid_at IS NOT NULL) AS bought,
  ${UNDELIVERED} AS undelivered, ${MISSING} AS missing,
  ${IS_VIDEO} AS video, ${DUE} AS due, ${SING_STAGE} AS sing, json_extract(o.sing_video, '$.file') IS NOT NULL AS sing_file,
  (SELECT COALESCE(SUM(p.amount_vnd), 0) FROM payment_attempts p WHERE p.order_id = o.id AND p.paid_at IS NOT NULL) AS paid_vnd,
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
const goneText = (r: Raw) => (r.trashed ? 'Đã xoá' : 'Khách đã xoá');
function makeBadge(r: Raw): Badge {
  if (r.cancelled_at) return {tone: 'none', text: 'Đã huỷ'};
  if (r.stage === 'failed') return {tone: 'bad', text: errorClass(r.error)};
  if (r.stage === 'ready') return {tone: 'ok', text: 'Xong'};
  return {tone: 'info', text: ({lyrics: 'Đang viết lời', producer: 'Đang thu', voice: 'Đang đổi giọng', deleted: goneText(r)} as Record<string, string>)[r.stage] ?? r.stage};
}
function deliverBadge(r: Raw): Badge {
  if (r.stage === 'deleted') return {tone: 'none', text: goneText(r)};
  if (r.cancelled_at) return r.undelivered ? {tone: 'warn', text: 'Đã huỷ, chưa hoàn tiền'} : {tone: 'none', text: 'Đã huỷ'};
  if (r.undelivered) {
    if (r.missing) return {tone: 'bad', text: 'Đã trả, thiếu quyền'};
    if (r.stage !== 'ready') return {tone: 'bad', text: 'Đã trả, chưa có bài'};
    return r.ac === 'running' ? {tone: 'warn', text: 'Đang thu acoustic'} : {tone: 'bad', text: r.ac === 'failed' ? 'Acoustic lỗi' : 'Chưa thu acoustic'};
  }
  return r.paid_at ? {tone: 'ok', text: 'Giao đủ'} : {tone: 'none', text: 'Chưa mua'};
}
/** Mot trang thai cho danh sach: viec gap nhat truoc. */
export function stateBadge(r: Raw): Badge {
  if (r.stage === 'deleted') return {tone: 'none', text: goneText(r)};
  const pay = payBadge(r);
  if (pay.text === 'Cần đối soát' || pay.text === 'Đang hoàn') return pay;
  if (r.cancelled_at) return {tone: 'none', text: 'Đã huỷ'};
  if (r.redo_at) return {tone: 'warn', text: 'Cần làm lại'};
  if (r.stage === 'failed') return {tone: 'bad', text: `Lỗi: ${errorClass(r.error)}`};
  if (r.stage !== 'ready') return makeBadge(r);
  if (r.sing === 'review') return {tone: 'warn', text: 'Video chờ duyệt'};
  if (r.sing === 'failed' && !r.sing_file) return {tone: 'bad', text: 'Quay video lỗi'};
  if (r.sing && r.sing !== 'ready' && r.sing !== 'failed') return {tone: 'info', text: 'Đang quay video'};
  if (r.undelivered) return deliverBadge(r);
  if (pay.text === 'Đã hoàn') return pay;
  return r.paid_at ? {tone: 'ok', text: 'Đã giao'} : {tone: 'none', text: 'Chưa mua'};
}
export const labels = (s: string | null) => { const own = s?.split(',') ?? []; return Object.keys(PRODUCT_LABEL).filter(p => own.includes(p)).map(p => PRODUCT_LABEL[p]); };
function toRow(r: Raw, s: Staff): OrderListRow {
  return {
    id: r.id, createdAt: r.created_at, customer: r.owner_email ? maskEmail(r.owner_email) : '(chưa có tài khoản)', products: labels(r.bought ?? r.ents),
    pay: payBadge(r), make: s.role === 'TC' ? null : makeBadge(r), deliver: deliverBadge(r), waitingSince: r.undelivered ? r.paid_at : null, assignee: r.assignee,
    kind: r.video ? 'video' : 'music', state: s.role === 'TC' ? payBadge(r) : stateBadge(r), paid: r.paid_vnd, dueAt: s.role === 'TC' ? null : r.due, mail: s.role === 'TC' ? null : mailNote(r),
  };
}

/** Dieu kien loc chung cho danh sach va tep CSV. */
function query(c: Ctx) {
  const scope = scopeSql(c.get('staff'));
  const q = oneLine(c.req.query('q'), 80);
  // Tim dung ma; khong tim theo email, khong goi y
  const where = q ? '(o.id = ? OR o.id IN (SELECT order_id FROM payment_attempts WHERE txn_ref = ?))' : (FILTERS[c.req.query('f') ?? 'all'] ?? FILTERS.all);
  const product = c.req.query('p') ?? '';
  const pay = c.req.query('pay') ?? '';
  const more: {sql: string; v?: string | number}[] = [
    ...(Object.hasOwn(PRODUCT_LABEL, product) ? [{sql: ' AND EXISTS (SELECT 1 FROM payment_attempts p JOIN payment_items_all i ON i.payment_id = p.payment_id WHERE p.order_id = o.id AND p.paid_at IS NOT NULL AND i.product_id = ?)', v: product}] : []),
    ...(/^[A-Z_]{4,20}$/.test(pay) ? [{sql: ' AND EXISTS (SELECT 1 FROM payment_attempts p WHERE p.order_id = o.id AND p.status = ?)', v: pay}] : []),
  ];
  const kind = c.req.query('k');
  if (kind === 'video') more.push({sql: ` AND ${IS_VIDEO}`});
  else if (kind === 'music') more.push({sql: ` AND NOT ${IS_VIDEO}`});
  const due = c.req.query('due');
  if (due === 'late') more.push({sql: ` AND ${DUE} < ?`, v: Date.now()});
  else if (due === 'soon') more.push({sql: ` AND ${DUE} BETWEEN ?`, v: Date.now()}, {sql: ' AND ?', v: Date.now() + SOON_MS});
  const who = c.req.query('a');
  if (who === 'none') more.push({sql: ' AND NOT EXISTS (SELECT 1 FROM order_assignments a WHERE a.order_id = o.id)'});
  else if (who) more.push({sql: ' AND EXISTS (SELECT 1 FROM order_assignments a WHERE a.order_id = o.id AND a.staff_id = ?)', v: who.slice(0, 60)});
  const cond = `${scope.sql} AND ${where}${more.map(m => m.sql).join('')}`;
  const args = [...scope.args, ...(q ? [q, q] : []), ...more.flatMap(m => m.v ?? [])];
  return {cond, args, order: c.req.query('f') === 'undelivered' && !q ? 'paid_at ASC' : due && !q ? 'due ASC' : 'o.created_at DESC'};
}
/** Con duoi chung nay thi coi la sap toi han. */
const SOON_MS = 10 * 60_000;

export async function listOrders(c: Ctx) {
  await need(c, 'O02', 'Xem danh sách đơn');
  const s = c.get('staff');
  const {cond, args, order} = query(c);
  const page = Math.max(0, Math.min(5000, Number(c.req.query('page')) || 0));
  const [rows, count, staff] = await Promise.all([
    c.env.DB.prepare(`SELECT ${COLS} FROM orders o WHERE ${cond} ORDER BY ${order} LIMIT ${PAGE} OFFSET ?`).bind(...args, page * PAGE).all<Raw>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM orders o WHERE ${cond}`).bind(...args).first<{n: number}>(),
    seesAll(s) ? staffOf(c.env, ['VH']) : [],
  ]);
  const songs = has(s, 'O11') ? await songInfo(c.env, rows.results.map(r => r.id)) : null;
  return c.json({rows: rows.results.map(r => ({...toRow(r, s), ...(songs ? {song: songs.get(r.id)} : {})})), total: count?.n ?? 0, page, pageSize: PAGE, staff} satisfies OrderList);
}

const CSV_MAX = 5000;
export async function exportOrders(c: Ctx) {
  await need(c, 'O02', 'Xuất CSV đơn hàng');
  const s = c.get('staff');
  const {cond, args, order} = query(c);
  const {results} = await c.env.DB.prepare(`SELECT ${COLS} FROM orders o WHERE ${cond} ORDER BY ${order} LIMIT ${CSV_MAX}`).bind(...args).all<Raw>();
  await audit(c, {perm: 'O02', action: `Xuất CSV ${results.length} đơn`});
  return csv(c, 'don-hang', ['Mã đơn', 'Tạo lúc', 'Loại', 'Gói đã mua', 'Trạng thái', 'Đã trả (đồng)', 'Phụ trách', 'Hạn giao'],
    results.map(r => toRow(r, s)).map(r => [r.id, vnTime(r.createdAt), KIND[r.kind].text, r.products.join(', '), r.state.text, r.paid, r.assignee ?? '', r.dueAt ? vnTime(r.dueAt) : '']));
}

async function scoped(c: Ctx, perm: 'O02' | 'O03' | 'O09' | 'O10' | 'M03' | 'M04' | 'M05' | 'U02', action: string): Promise<Raw> {
  const id = c.req.param('id') ?? '';
  await need(c, perm, action, id);
  const scope = scopeSql(c.get('staff'));
  const r = await c.env.DB.prepare(`SELECT ${COLS} FROM orders o WHERE o.id = ? AND ${scope.sql}`).bind(id, ...scope.args).first<Raw>();
  return r ?? refuse(c, perm, action, id, 'Không có hoặc ngoài phạm vi', HIDDEN, 404);
}

export const parse = <T,>(s: string | null | undefined, fallback: T): T => {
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
  const row = (await anyRow(env, raw.id))!;
  const [pays, ents, claims, trail, terms, asg, mailTo] = await Promise.all([
    paymentRows(env, 'p.order_id = ?', [raw.id]),
    env.DB.prepare('SELECT product_id, payment_id, granted_at FROM entitlements_all WHERE order_id = ?').bind(raw.id).all<{product_id: string; payment_id: string; granted_at: number}>(),
    env.DB.prepare('SELECT id, issue, status, waiting_on, assignee FROM claims WHERE order_id = ? ORDER BY created_at DESC LIMIT 20').bind(raw.id).all<{id: string; issue: string; status: string; waiting_on: string | null; assignee: string | null}>(),
    env.DB.prepare("SELECT at, staff_name, role, perm, action, reason FROM staff_audit WHERE target = ? AND result = 'allow' AND perm IN ('O03','O09','O10','M02','M03','M04','M05','U02','O11') ORDER BY at DESC LIMIT 30").bind(raw.id).all<{at: number; staff_name: string; role: string; perm: string; action: string; reason: string | null}>(),
    row.owner_email ? env.DB.prepare('SELECT terms_version FROM users WHERE email = ?').bind(row.owner_email).first<{terms_version: string | null}>() : null,
    env.DB.prepare('SELECT note FROM order_assignments WHERE order_id = ?').bind(raw.id).first<{note: string | null}>(),
    has(s, 'O09') ? Promise.resolve(verifiedAddress(row)) : null,
  ]);
  const owned = new Map(ents.results.map(e => [e.product_id, e.granted_at]));
  const own = (p: string) => owned.has(p);
  const gifts = ents.results.filter(e => e.payment_id === 'gift').map(e => e.product_id);
  const can05 = has(s, 'M05') && canGiftPack(row);
  const holds = can05 ? await ownedProducts(env.DB, raw.id) : [];
  const missing = [...new Set(pays.flatMap(p => p.missing))];
  const got = pays.filter(p => p.paidAt).reduce((n, p) => n + p.amount, 0);
  const refundState = await env.DB.prepare('SELECT r.status FROM refund_requests r JOIN payment_attempts p ON p.payment_id = r.payment_id WHERE p.order_id = ? ORDER BY r.created_at DESC LIMIT 1').bind(raw.id).first<{status: string}>();
  const refundText: Record<string, string> = {pending: 'Chờ duyệt', returned: 'Đang bổ sung', approved: 'Đã duyệt', sending: 'Đang gửi lệnh', sent: 'Đã gửi lệnh', unknown: 'Cần đối soát', done: 'Đã hoàn', failed: 'Thất bại', rejected: 'Đã từ chối'};

  const answers = parse<Partial<Answers>>(row.answers, {});
  const takes = parse<(Take & {round?: number})[]>(row.takes, []);
  const sent = row.unlocked_at ? sentTake(row) : null;
  const owns = (p: string, yes: boolean): Badge => (gifts.includes(p) ? {tone: 'ok', text: 'Được tặng'} : own(p) || yes ? {tone: 'ok', text: 'Đã mở'} : missing.includes(PRODUCT_LABEL[p]) ? {tone: 'bad', text: 'Thiếu quyền'} : {tone: 'none', text: 'Chưa mua'});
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
  if (!finance && row.stage === 'failed' && !row.cancelled_at) tl.push({at: row.updated_at, kind: 'err', text: `Tạo bài lỗi: ${errorClass(row.error)}`, who: 'Hệ thống'});
  for (const p of pays) {
    tl.push({at: p.createdAt, kind: 'pay', text: `Tạo lượt thanh toán ${p.amount.toLocaleString('vi-VN')}₫`, who: 'Khách'});
    if (p.paidAt) tl.push({at: p.paidAt, kind: 'pay', text: `VNPAY xác nhận ${p.amount.toLocaleString('vi-VN')}₫`, who: 'Đối tác · VNPAY'});
  }
  for (const e of ents.results) if (e.payment_id !== 'gift') tl.push({at: e.granted_at, kind: 'sys', text: `Cấp quyền: ${PRODUCT_LABEL[e.product_id] ?? e.product_id}`, who: 'Hệ thống'});
  if (!finance && row.email_sent_at) tl.push({at: row.email_sent_at, kind: 'sys', text: 'Đã gửi email "bài hát đã xong"', who: 'Hệ thống'});
  if (!finance && row.email_status === 'failed') tl.push({at: row.updated_at, kind: 'err', text: 'Gửi email giao bài thất bại', who: 'Hệ thống'});
  for (const a of trail.results) tl.push({at: a.at, kind: 'staff', text: a.perm === 'M05' && a.reason ? `${a.action}. Lý do: ${a.reason}` : a.action, who: `${a.role} · ${a.staff_name}`});
  tl.sort((a, b) => a.at - b.at);

  const emailText: Record<string, string> = {sent: 'Đã gửi', pending: 'Chờ gửi', sending: 'Đang gửi', failed: 'Gửi lỗi', unconfigured: 'Chưa cấu hình gửi email', skipped: 'Không gửi'};
  const facts: [string, string][] = [['Khách', raw.owner_email ? `${maskEmail(raw.owner_email)} · đã xác minh` : 'Chưa có tài khoản']];
  if (!finance) facts.push(['Kiểu tạo', answers.lyricsMode === 'own' ? 'Lời của khách' : 'Kể chuyện'], ['Email giao bài', emailText[row.email_status] ?? row.email_status]);
  if (terms?.terms_version) facts.push(['Điều khoản đã đồng ý', terms.terms_version]);
  facts.push(['Người phụ trách', raw.assignee ? `${raw.assignee}${asg?.note ? ` · ${asg.note}` : ''}` : 'Chưa phân công'], ['Lời bài', 'Không hiển thị trong Admin']);

  return {
    ...toRow(raw, s),
    ...(has(s, 'O11') ? {song: (await songInfo(env, [raw.id])).get(raw.id)} : {}),
    states: [
      {label: 'Đơn', value: raw.stage === 'deleted' ? `${goneText(raw)} nội dung` : toRow(raw, s).products.join(' + ') || 'Chưa mua gói nào', tone: 'none'},
      {label: 'Thanh toán', value: got ? `Đã thu ${got.toLocaleString('vi-VN')}₫` : payBadge(raw).text, tone: payBadge(raw).tone},
      {label: 'Quyền lợi', value: missing.length ? `Thiếu: ${missing.join(', ')}` : owned.size || row.unlocked_at ? 'Đã cấp đủ' : 'Chưa cấp', tone: missing.length ? 'bad' : owned.size ? 'ok' : 'none'},
      ...(gifts.length ? [{label: 'Được tặng', value: gifts.map(p => PRODUCT_LABEL[p] ?? p).join(', '), tone: 'none' as const}] : []),
      {label: 'Hoàn', value: refundState ? (refundText[refundState.status] ?? refundState.status) : 'Chưa có yêu cầu', tone: 'none'},
    ],
    facts, versions, regensUsed: regens.filter(r => r.status !== 'failed').length, regensMax: regensMax(row), payments: pays as PaymentRow[], timeline: tl,
    claims: claims.results.map(k => ({id: k.id, issue: k.issue, status: claimBadge(k)})),
    wish: finance || raw.stage === 'deleted' ? [] : wishOf(answers),
    cost: has(s, 'R06') ? {music: row.cost_usd, video: parse<{cost?: number}>(row.sing_video, {}).cost ?? 0} : null,
    giftable: can05 ? GIFT_IDS.map(id => ({id, vnd: PRICES[id], no: holds.includes(id) ? 'Khách đã có gói này.' : id === 'acoustic' ? noAcoustic(env, ents.results) : null})) : null,
    giftMail: can05 && !mockLogin(env) && !!verifiedAddress(row),
    mailIssue: finance ? null : await mailIssue(env, row),
    redo: raw.redo_at ? {at: raw.redo_at, note: raw.redo_note} : null,
    cancelled: raw.cancelled_at ? {at: raw.cancelled_at, reason: raw.cancel_reason ?? ''} : null,
    can: {
      rerun: has(s, 'M03') && canRerun(raw), gift: has(s, 'M04') && canGift(raw), cancel: has(s, 'O10') && !noCancel(raw), redoDone: has(s, 'M03') && !!raw.redo_at,
      assign: has(s, 'O03'), resend: !!mailTo && row.stage === 'ready', reveal: has(s, 'U02') && !finance && raw.stage !== 'deleted', trash: has(s, 'O11') && raw.stage !== 'deleted',
    },
    staff: has(s, 'O03') ? await staffOf(env, ['VH']) : [],
  };
}

/** Lua chon co san tren form: dip, phong cach, giong. Khong phai chu khach tu viet. */
function wishOf(a: Partial<Answers>): [string, string][] {
  const s = a.studio;
  const style = s ? STUDIO_STYLES[s.style]?.[0] : a.genre ? GENRES[a.genre]?.[0] : null;
  const voice = s ? (s.mine ? 'Giọng của khách' : STUDIO_VOICES[s.voice]?.name) : a.voice ? VOICES[a.voice] : null;
  return [...(occLabel(a) ? [['Dịp', occLabel(a)] as [string, string]] : []), ...(style ? [['Phong cách', style] as [string, string]] : []), ...(voice ? [['Giọng hát', voice] as [string, string]] : [])];
}
const HIDDEN_TEST = 'Đã che trên bản thử';
/** Mo ten nguoi nhan va cau chuyen khach viet. Moi lan mo ghi nhat ky; nhat ky khong chua noi dung. */
export async function revealOrder(c: Ctx) {
  const raw = await scoped(c, 'U02', 'Mở nội dung khách nhập');
  if (raw.stage === 'deleted') throw new AdminError('Đơn này đã xoá.', 409);
  const row = (await getRow(c.env, raw.id))!;
  const a = parse<Partial<Answers>>(row.answers, {});
  await audit(c, {perm: 'U02', action: 'Mở nội dung khách nhập', target: raw.id});
  const rows: [string, string][] = ([['Người nhận', a.name], ['Người gửi', a.sender], ['Điểm đáng quý', a.qualities], ['Kỷ niệm', a.memories], ['Lời nhắn', a.dedication], ['Lời khách tự viết', a.lyricsMode === 'own' ? a.ownLyrics : '']] as const)
    .flatMap(([k, v]) => (v?.trim() ? [[k, mockLogin(c.env) ? HIDDEN_TEST : v.trim()] as [string, string]] : []));
  return c.json({rows});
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
  await audit(c, {perm: 'O03', action: `Giao cho ${who.name}`, target: raw.id, from: raw.assignee ?? 'chưa giao', to: who.name});
  await c.env.DB.prepare(`INSERT INTO order_assignments (order_id, staff_id, assigned_by, assigned_at, note) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(order_id) DO UPDATE SET staff_id = excluded.staff_id, assigned_by = excluded.assigned_by, assigned_at = excluded.assigned_at, note = excluded.note`)
    .bind(raw.id, who.id, c.get('staff').id, Date.now(), oneLine(b.note, 200) || null).run();
  return c.json(await buildDetail(c, {...raw, assignee: who.name}));
}

const RESEND_GAP_MS = 10 * 60_000;
export async function resendEmail(c: Ctx) {
  const raw = await scoped(c, 'O09', 'Gửi lại email giao');
  if (mockLogin(c.env)) throw new AdminError('Bản thử không gửi email cho khách.', 409);
  const row = (await anyRow(c.env, raw.id))!;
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

// ── Xu ly don ──
const MAX_BONUS = 5;
const canRerun = (r: Raw) => r.stage === 'failed' && !r.cancelled_at && !r.replaced_by && r.reruns < MAX_RERUNS;
export const canGift = (r: Pick<Raw, 'stage' | 'unlocked_at' | 'bonus_regens'>) => r.stage === 'ready' && !!r.unlocked_at && r.bonus_regens < MAX_BONUS;
/** Ly do khong huy duoc, null: huy duoc. */
function noCancel(r: Raw): string | null {
  if (r.cancelled_at) return 'Đơn này đã huỷ rồi.';
  if (r.stage === 'deleted') return 'Đơn này đã xoá.';
  if (r.replaced_by) return 'Khách đã tạo đơn khác thay đơn này.';
  if (r.sing && !['ready', 'failed'].includes(r.sing)) return 'Đơn đang quay video, chờ quay xong rồi huỷ.';
  if (r.paid_at && !r.undelivered) return 'Đơn đã giao đủ. Cần trả tiền cho khách thì lập đề nghị hoàn ở Tài chính.';
  return null;
}
export async function reasonOf(c: Ctx) {
  const reason = oneLine((await body(c)).reason, 200);
  if (reason.length < 5) throw new AdminError('Ghi lý do, ít nhất 5 ký tự.');
  if (/[^\s@]+@[^\s@]+/.test(reason)) throw new AdminError('Lý do được lưu vào nhật ký, đừng ghi email của khách.');
  return reason;
}
const reload = async (c: Ctx, id: string) => (await c.env.DB.prepare(`SELECT ${COLS} FROM orders o WHERE o.id = ?`).bind(id).first<Raw>())!;

export async function rerun(c: Ctx) {
  const raw = await scoped(c, 'M03', 'Chạy lại đơn lỗi');
  if (mockLogin(c.env)) throw new AdminError('Bản thử không chạy lại đơn, vì mỗi lần chạy tốn tiền thật.', 409);
  if (!canRerun(raw)) throw new AdminError(raw.reruns >= MAX_RERUNS ? `Đơn này đã chạy lại ${MAX_RERUNS} lần, cần xem kỹ nguyên nhân.` : 'Đơn này không còn lỗi.', 409);
  let done: boolean;
  try {
    done = await rerunOrder(c.env, raw.id);
  } catch (e) {
    console.error('admin_rerun_failed', raw.id, e instanceof Error ? e.message : String(e));
    const why = errorClass(e instanceof Error ? e.message : String(e));
    await audit(c, {perm: 'M03', action: 'Chạy lại đơn lỗi', target: raw.id, ok: false, reason: why});
    throw new AdminError(`Chưa chạy lại được: ${why}.`, 409);
  }
  if (!done) throw new AdminError('Đơn vừa được chạy lại, chờ 1 phút.', 409);
  const next = await reload(c, raw.id);
  await audit(c, {perm: 'M03', action: 'Chạy lại đơn lỗi', target: raw.id, from: makeBadge(raw).text, to: makeBadge(next).text});
  return c.json(await buildDetail(c, next));
}

/** Tang mot luot tao lai va bao khach bang email. */
export async function giftRegen(c: Ctx) {
  const raw = await scoped(c, 'M04', 'Tặng lượt tạo lại');
  if (!canGift(raw)) throw new AdminError(raw.bonus_regens >= MAX_BONUS ? `Mỗi đơn chỉ tặng tối đa ${MAX_BONUS} lượt.` : 'Chỉ tặng được cho bài đã xong và đã mở khoá.', 409);
  // So voi so vua doc: bam hai lan chi tang mot
  const r = await c.env.DB.prepare('UPDATE orders SET bonus_regens = bonus_regens + 1 WHERE id = ? AND bonus_regens = ?').bind(raw.id, raw.bonus_regens).run();
  if (r.meta.changes !== 1) throw new AdminError('Vừa có người tặng lượt cho đơn này, tải lại trang để xem.', 409);
  const row = (await getRow(c.env, raw.id))!;
  await audit(c, {perm: 'M04', action: 'Tặng một lượt tạo lại', target: raw.id, from: `${regensMax(row) - 1} lượt`, to: `${regensMax(row)} lượt`});
  if (verifiedAddress(row)) c.executionCtx.waitUntil(sendVideoReady(c.env, row, {
    kicker: 'QUÀ TỪ SOLSONG', name: '', subject: 'Solsong tặng bạn một lượt tạo lại bài hát', head: 'Bạn có thêm một lượt tạo lại miễn phí', button: 'Tạo lại bài hát',
    body: 'Mở trang bài hát, bấm "Tạo lại" để có thêm 2 bản mới. Các bản cũ vẫn giữ nguyên.',
  }).catch(e => console.error('gift_mail_failed', e instanceof Error ? e.message : String(e))));
  return c.json(await buildDetail(c, await reload(c, raw.id)));
}

const GIFT_IDS = Object.keys(GIFTS) as GiftId[];
const canGiftPack = (r: Pick<OrderRow, 'stage' | 'unlocked_at' | 'cancelled_at'>) => r.stage === 'ready' && !!r.unlocked_at && !r.cancelled_at;
/** Ban acoustic chay may ngay nen ban thu khong tang; don mo khoa truoc khi co cong thanh toan khong co giao dich de gan viec thu. */
const noAcoustic = (env: Env, ents: {product_id: string; payment_id: string}[]): string | null =>
  mockLogin(env) ? 'Bản thử không tặng gói này, vì thu một bản tốn tiền thật.' : ents.some(e => e.product_id === 'song' && e.payment_id !== 'gift') ? null : 'Đơn cũ không có giao dịch nên không thu thêm được.';
const GIFT_SAYS: Record<GiftId, string> = {
  download: 'Mở trang bài hát là tải được ngay file MP3, WAV và lời bài hát.', karaoke: 'Mở trang bài hát để hát theo karaoke và tải beat.',
  acoustic: 'Bản acoustic đang được thu, vài phút nữa sẽ có ở trang bài hát.', slideshow: 'Mở trang bài hát, thêm ảnh rồi bấm Tạo video để có video ảnh kỷ niệm.',
};
/** Tang goi cho khach: dung duoc ngay, khong co giao dich nen khong tinh doanh thu. */
export async function giftPack(c: Ctx) {
  const raw = await scoped(c, 'M05', 'Tặng gói');
  const reason = await reasonOf(c);
  const b = await body(c);
  const want = GIFT_IDS.filter(id => Array.isArray(b.products) && b.products.includes(id));
  if (!want.length || want.length !== (b.products as unknown[]).length) throw new AdminError('Chọn gói muốn tặng.');
  const row = (await getRow(c.env, raw.id))!;
  if (!canGiftPack(row)) throw new AdminError('Chỉ tặng được cho bài đã xong và khách đã mua gói cơ bản.', 409);
  const holds = await ownedProducts(c.env.DB, raw.id);
  const dup = want.find(id => holds.includes(id));
  if (dup) throw new AdminError(`Khách đã có gói ${GIFTS[dup].label}.`, 409);
  if (want.includes('acoustic')) {
    const {results} = await c.env.DB.prepare('SELECT product_id, payment_id FROM entitlements WHERE order_id = ?').bind(raw.id).all<{product_id: string; payment_id: string}>();
    const no = noAcoustic(c.env, results);
    if (no) throw new AdminError(no, 409);
  }
  const given = (await grantGifts(c.env.DB, {orderId: raw.id, products: want, staffId: c.get('staff').id, reason, now: Date.now()})) as GiftId[];
  if (!given.length) throw new AdminError('Khách vừa có gói này rồi, tải lại trang để xem.', 409);
  const names = given.map(id => GIFTS[id].label).join(', ');
  await audit(c, {perm: 'M05', action: `Tặng gói: ${names}`, target: raw.id, reason});
  if (given.includes('acoustic')) c.executionCtx.waitUntil(fulfillAcoustic(c.env, raw.id).catch(e => console.error('gift_acoustic_failed', raw.id, e instanceof Error ? e.message : String(e))));
  if (b.mail === true && !mockLogin(c.env) && verifiedAddress(row)) c.executionCtx.waitUntil(sendVideoReady(c.env, row, {
    kicker: 'QUÀ TỪ SOLSONG', name: '', subject: `Solsong tặng bạn gói ${names}`, head: `Bạn được tặng gói ${names}`, button: 'Mở bài hát', body: `${given.map(id => GIFT_SAYS[id]).join(' ')} Bạn không phải trả thêm tiền.`,
  }).catch(e => console.error('gift_mail_failed', e instanceof Error ? e.message : String(e))));
  return c.json(await buildDetail(c, await reload(c, raw.id)));
}

/** Huy don. Da tra tien thi lap de nghi hoan cho Tai chinh duyet; khong tu hoan. */
export async function cancel(c: Ctx) {
  const raw = await scoped(c, 'O10', 'Huỷ đơn');
  const reason = await reasonOf(c);
  const no = noCancel(raw);
  if (no) throw new AdminError(no, 409);
  if (!(await cancelOrder(c.env, raw.id, reason))) throw new AdminError('Đơn vừa đổi trạng thái, tải lại trang để xem.', 409);
  await audit(c, {perm: 'O10', action: 'Huỷ đơn', target: raw.id, reason, from: stateBadge(raw).text, to: 'Đã huỷ'});
  const now = Date.now();
  for (const p of await paymentRows(c.env, 'p.order_id = ?', [raw.id])) {
    if (!p.refundable) continue;
    const id = await proposeRefund(c.env, c.get('staff'), p.ref, {amount: p.refundable, reason: `Huỷ đơn: ${reason}`, customerAt: null, basisAt: now});
    if (id) await audit(c, {perm: 'O10', action: `Lập đề nghị hoàn ${id}`, target: p.ref});
  }
  return c.json(await buildDetail(c, await reload(c, raw.id)));
}

export async function redoDone(c: Ctx) {
  const raw = await scoped(c, 'M03', 'Đánh dấu đã làm lại');
  const r = await c.env.DB.prepare('UPDATE orders SET redo_at = NULL, redo_note = NULL WHERE id = ? AND redo_at IS NOT NULL').bind(raw.id).run();
  if (r.meta.changes !== 1) throw new AdminError('Đơn này không còn trong hàng chờ làm lại.', 409);
  await audit(c, {perm: 'M03', action: 'Đã làm lại xong', target: raw.id, from: 'Cần làm lại', to: 'Xong'});
  return c.json(await buildDetail(c, await reload(c, raw.id)));
}

export async function undeliveredRows(env: Env, limit: number, staffId?: string) {
  const mine = staffId ? 'AND o.id IN (SELECT order_id FROM order_assignments WHERE staff_id = ?)' : '';
  const {results} = await env.DB.prepare(`SELECT ${COLS} FROM orders o WHERE ${UNDELIVERED} ${mine} ORDER BY paid_at LIMIT ${limit}`).bind(...(staffId ? [staffId] : [])).all<Raw>();
  return results.map(r => ({id: r.id, text: deliverBadge(r).text, at: r.paid_at ?? r.created_at, assignee: r.assignee, tone: deliverBadge(r).tone}));
}
