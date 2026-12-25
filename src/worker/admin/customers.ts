// Khach hang trong admin: danh sach, ho so, khoa tai khoan. Email va so dien thoai luon che; bam Hien moi mo, co nhat ky.
import {type CustomerDetail, type CustomerGroup, type CustomerList, type CustomerRow} from '../../shared/admin';
import {mockLogin} from './access';
import {claimBadge} from './claims';
import {AdminError, audit, auditStmt, body, type Ctx, has, HIDDEN, maskEmail, need, oneLine, refuse, staffNames} from './guard';
import {COLS, labels, LIVE, type Raw, scopeSql, stateBadge} from './orders';
import {paymentRows} from './payments';

const PAGE = 20;
type User = {ref: string; email: string; name: string; phone: string | null; created_at: number; last_login_at: number | null; locked_at: number | null; locked_by: string | null; lock_reason: string | null; paid: number; total: number};
const PAID = `(SELECT COUNT(DISTINCT p.order_id) FROM orders o JOIN payment_attempts p ON p.order_id = o.id WHERE o.owner_email = u.email AND p.status IN ${LIVE})`;
const USER = `u.ref, u.email, u.name, u.phone, u.created_at, u.last_login_at, u.locked_at, u.locked_by, u.lock_reason, ${PAID} AS paid,
  (SELECT COALESCE(SUM(p.amount_vnd), 0) FROM orders o JOIN payment_attempts p ON p.order_id = o.id WHERE o.owner_email = u.email AND p.status IN ${LIVE}) AS total`;
const GROUPS: Record<CustomerGroup, string> = {none: `${PAID} = 0`, new: `${PAID} = 1`, back: `${PAID} >= 2`};

/** 090•••123 */
const maskPhone = (p: string | null) => (p ? `${p.slice(0, 3)}•••${p.replace(/\s/g, '').slice(-3)}` : null);
const toRow = (c: Ctx, u: User): CustomerRow => ({
  ref: u.ref, email: maskEmail(u.email), group: u.paid >= 2 ? 'back' : u.paid ? 'new' : 'none', paidOrders: u.paid, total: u.total, locked: !!u.locked_at, createdAt: u.created_at,
  // Ban thu ai cung vao duoc nen che ca ten
  name: mockLogin(c.env) ? `Khách ${u.ref.slice(0, 4)}` : u.name,
});

export async function listCustomers(c: Ctx) {
  await need(c, 'U01', 'Xem danh sách khách hàng');
  const b = await body(c);
  const q = oneLine(b.q, 200).toLowerCase();
  // Khach dang ky sau migration chua co ma
  await c.env.DB.prepare('UPDATE users SET ref = lower(hex(randomblob(8))) WHERE ref IS NULL').run();
  const where: string[] = [];
  const args: unknown[] = [];
  if (q) {
    if (mockLogin(c.env)) throw new AdminError('Bản thử không tìm khách theo email hay số điện thoại.', 409);
    // Chi tim dung ca chuoi, khong goi y
    if (q.includes('@')) where.push('u.email = ?');
    else where.push("replace(replace(replace(u.phone, ' ', ''), '.', ''), '-', '') = ?");
    args.push(q.includes('@') ? q : q.replace(/[\s.-]/g, ''));
    await audit(c, {perm: 'U01', action: 'Tìm khách theo email hoặc số điện thoại'});
  } else {
    if (typeof b.group === 'string' && Object.hasOwn(GROUPS, b.group)) where.push(GROUPS[b.group as CustomerGroup]);
    if (b.status === 'locked') where.push('u.locked_at IS NOT NULL');
    else if (b.status === 'active') where.push('u.locked_at IS NULL');
  }
  const cond = where.join(' AND ') || '1';
  const page = Math.max(0, Math.min(5000, Math.floor(Number(b.page)) || 0));
  const [rows, count] = await Promise.all([
    c.env.DB.prepare(`SELECT ${USER} FROM users u WHERE ${cond} ORDER BY u.created_at DESC LIMIT ${PAGE} OFFSET ?`).bind(...args, page * PAGE).all<User>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM users u WHERE ${cond}`).bind(...args).first<{n: number}>(),
  ]);
  return c.json({rows: rows.results.map(u => toRow(c, u)), total: count!.n, page, pageSize: PAGE} satisfies CustomerList);
}

async function load(c: Ctx, perm: 'U01' | 'U02' | 'U03', action: string): Promise<User> {
  const ref = c.req.param('ref') ?? '';
  await need(c, 'U01', action, ref);
  if (perm !== 'U01') await need(c, perm, action, ref);
  const u = await c.env.DB.prepare(`SELECT ${USER} FROM users u WHERE u.ref = ?`).bind(ref).first<User>();
  return u ?? refuse(c, perm, action, ref, 'Không có khách này', HIDDEN, 404);
}

async function build(c: Ctx, u: User): Promise<CustomerDetail> {
  const s = c.get('staff');
  const mine = scopeSql(s);
  const db = c.env.DB;
  const [orders, pays, claims, made, names] = await Promise.all([
    db.prepare(`SELECT ${COLS}, (${mine.sql}) AS open FROM orders o WHERE o.owner_email = ? AND o.stage != 'deleted' ORDER BY o.created_at DESC LIMIT 30`).bind(...mine.args, u.email).all<Raw & {open: number}>(),
    paymentRows(c.env, 'p.order_id IN (SELECT id FROM orders WHERE owner_email = ?)', [u.email]),
    db.prepare('SELECT id, issue, status, waiting_on, assignee FROM claims WHERE user_email = ?1 OR email = ?1 ORDER BY created_at DESC LIMIT 20').bind(u.email).all<{id: string; issue: string; status: string; waiting_on: string | null; assignee: string | null}>(),
    db.prepare("SELECT COUNT(*) AS n FROM orders WHERE owner_email = ? AND stage != 'deleted'").bind(u.email).first<{n: number}>(),
    u.locked_by ? staffNames(c.env) : null,
  ]);
  return {
    ...toRow(c, u), phone: maskPhone(u.phone), lastLoginAt: u.last_login_at, made: made!.n,
    lock: u.locked_at ? {at: u.locked_at, by: names?.get(u.locked_by!) ?? '(đã rời)', reason: u.lock_reason ?? ''} : null,
    orders: orders.results.map(r => ({id: r.id, at: r.created_at, products: labels(r.bought), paid: r.paid_vnd, state: stateBadge(r), open: has(s, 'O02') && !!r.open})),
    payments: pays.map(p => ({ref: p.ref, orderId: p.orderId, at: p.createdAt, amount: p.amount, status: p.status})),
    claims: claims.results.map(k => ({id: k.id, issue: k.issue, status: claimBadge(k)})),
    can: {reveal: has(s, 'U02'), lock: has(s, 'U03')},
  };
}
export async function customerDetail(c: Ctx) {
  const u = await load(c, 'U01', 'Mở hồ sơ khách');
  await audit(c, {perm: 'U01', action: 'Mở hồ sơ khách', target: u.ref});
  return c.json(await build(c, u));
}

export async function revealCustomer(c: Ctx) {
  const what = (await body(c)).what === 'phone' ? 'phone' : 'email';
  const action = what === 'phone' ? 'Xem số điện thoại khách' : 'Xem email khách';
  const u = await load(c, 'U02', action);
  await audit(c, {perm: 'U02', action, target: u.ref});
  return c.json({value: mockLogin(c.env) ? 'Đã che trên bản thử' : (u[what] ?? 'Chưa có')});
}

/** Khoa: khach bi dang xuat va khong dang nhap lai duoc; bai da mua, link chia se khong doi. */
export async function lockCustomer(c: Ctx) {
  const b = await body(c);
  const lock = b.lock === true;
  const action = lock ? 'Khoá tài khoản khách' : 'Mở khoá tài khoản khách';
  const u = await load(c, 'U03', action);
  const reason = oneLine(b.reason, 200);
  if (reason.length < 5) throw new AdminError('Ghi lý do, ít nhất 5 ký tự.');
  if (/[^\s@]+@[^\s@]+/.test(reason)) throw new AdminError('Lý do được lưu vào nhật ký, đừng ghi email của khách.');
  const s = c.get('staff');
  const db = c.env.DB;
  const now = Date.now();
  const r = await (lock
    ? db.prepare('UPDATE users SET locked_at = ?, locked_by = ?, lock_reason = ? WHERE ref = ? AND locked_at IS NULL').bind(now, s.id, reason, u.ref)
    : db.prepare('UPDATE users SET locked_at = NULL, locked_by = NULL, lock_reason = NULL WHERE ref = ? AND locked_at IS NOT NULL').bind(u.ref)).run();
  if (r.meta.changes !== 1) throw new AdminError(lock ? 'Tài khoản này đã bị khoá rồi.' : 'Tài khoản này không bị khoá.', 409);
  await db.batch([auditStmt(c.env, s, {perm: 'U03', action, target: u.ref, reason, from: lock ? 'hoạt động' : 'đã khoá', to: lock ? 'đã khoá' : 'hoạt động'}), ...(lock ? [db.prepare('DELETE FROM sessions WHERE email = ?').bind(u.email)] : [])]);
  return c.json(await build(c, await load(c, 'U03', action)));
}
