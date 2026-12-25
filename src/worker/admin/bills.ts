// Chi phi: AI may tu ghi, cac khoan khac nhap tay moi thang, phi cong tu tinh. Doi soat tep VNPAY va bao cao thang.
import {type BillsView, COST_ITEMS, type CostItem, type FixedCost, type ReconList, type ReconView, USD_VND, VNPAY_FEE} from '../../shared/admin';
import type {Env} from '../pipeline';
import {AdminError, audit, body, type Ctx, csv, has, need, oneLine, staffNames} from './guard';
import {periodDays, periodStart, PRODUCT_LABEL, SIM_PREFIX} from './payments';
import {aiCost} from './reports';

const DAY = 86400_000;
const VN = 7 * 3600_000;
const monthOf = (t: number) => new Date(t + VN).toISOString().slice(0, 7);
/** [dau thang, dau thang sau) theo gio Viet Nam. */
function monthRange(m: string): [number, number] {
  const [y, mm] = m.split('-').map(Number);
  return [Date.UTC(y, mm - 1, 1) - VN, Date.UTC(y, mm, 1) - VN];
}
function monthArg(v: unknown): string {
  const now = monthOf(Date.now());
  const m = String(v || now);
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(m) || m > now || m < '2026-01') throw new AdminError('Tháng không hợp lệ.');
  return m;
}
type Saved = {month: string; item: string; amount: number; note: string | null; by_id: string; at: number};
const toVnd = (i: CostItem, n: number) => (i.unit === 'usd' ? n * USD_VND : n);
const show = (i: CostItem, n: number) => (i.unit === 'usd' ? `$${n.toFixed(2)}` : `${n.toLocaleString('vi-VN')}₫`);

/** Chi phi nhap tay chia deu theo ngay trong [from, to). vnd null: ca ky chua nhap; part: con ngay chua nhap. */
export async function fixedCosts(env: Env, from: number, to: number, gross: number): Promise<FixedCost[]> {
  const {results} = await env.DB.prepare('SELECT * FROM manual_costs WHERE month >= ? AND month <= ?').bind(monthOf(from), monthOf(to - 1)).all<Saved>();
  const out: FixedCost[] = [...new Set(COST_ITEMS.map(i => i.group))].map(group => {
    let sum = 0, hit = 0, miss = 0;
    for (const i of COST_ITEMS.filter(x => x.group === group)) for (let t = from; t < to; t += DAY) {
      const m = monthOf(t);
      const r = results.find(x => x.month === m && x.item === i.key);
      const [a, b] = monthRange(m);
      if (r) sum += toVnd(i, r.amount) / ((b - a) / DAY), hit++;
      else miss++;
    }
    return {label: group, vnd: hit ? Math.round(sum) : null, part: !!hit && !!miss};
  });
  return [...out, {label: 'Phí cổng VNPAY', vnd: Math.round(gross * VNPAY_FEE), part: false}];
}

async function build(c: Ctx, month: string): Promise<BillsView> {
  const env = c.env;
  const now = Date.now();
  const [a, b] = monthRange(month);
  const [ai, saved, gross, names] = await Promise.all([
    aiCost(env, periodStart(periodDays(c.req.query('days')), now), now + 1),
    env.DB.prepare('SELECT * FROM manual_costs WHERE month = ?').bind(month).all<Saved>(),
    env.DB.prepare('SELECT COALESCE(SUM(amount_vnd), 0) AS n FROM payment_attempts WHERE paid_at >= ? AND paid_at < ?').bind(a, b).first<{n: number}>(),
    staffNames(env),
  ]);
  return {
    ai: ai.rows, month, canEdit: has(c.get('staff'), 'F09'), gross: gross!.n, fee: Math.round(gross!.n * VNPAY_FEE),
    items: COST_ITEMS.map(i => {
      const r = saved.results.find(x => x.item === i.key);
      return {...i, amount: r?.amount ?? null, note: r?.note ?? null, by: r ? (names.get(r.by_id) ?? '(đã rời)') : null, at: r?.at ?? null};
    }),
  };
}
export async function billsView(c: Ctx) {
  await need(c, 'F08', 'Xem chi phí');
  return c.json(await build(c, monthArg(c.req.query('month'))));
}
export async function saveBill(c: Ctx) {
  await need(c, 'F09', 'Nhập chi phí');
  const b = await body(c);
  const month = monthArg(b.month);
  const item = COST_ITEMS.find(i => i.key === b.item);
  if (!item) throw new AdminError('Khoản chi không hợp lệ.');
  const old = await c.env.DB.prepare('SELECT * FROM manual_costs WHERE month = ? AND item = ?').bind(month, item.key).first<Saved>();
  const n = b.amount;
  if (n !== null && (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || toVnd(item, n) > 100_000_000_000)) throw new AdminError('Số tiền không hợp lệ.');
  await audit(c, {perm: 'F09', action: `Nhập chi phí ${item.label}`, target: month, from: old ? show(item, old.amount) : 'chưa nhập', to: n === null ? 'bỏ trống' : show(item, n)});
  if (n === null) await c.env.DB.prepare('DELETE FROM manual_costs WHERE month = ? AND item = ?').bind(month, item.key).run();
  else await c.env.DB.prepare(`INSERT INTO manual_costs (month, item, amount, note, by_id, at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(month, item) DO UPDATE SET amount = excluded.amount, note = excluded.note, by_id = excluded.by_id, at = excluded.at`).bind(month, item.key, n, oneLine(b.note, 200) || null, c.get('staff').id, Date.now()).run();
  return c.json(await build(c, month));
}

// ── Doi soat VNPAY ──
const ROWS_MAX = 20_000;
const LIST_MAX = 100;
type Pay = {txn_ref: string; amount_vnd: number; paid_at: number | null; sim: number};
const PAY = `SELECT txn_ref, amount_vnd, paid_at, COALESCE(provider_transaction_no LIKE '${SIM_PREFIX}%', 0) AS sim FROM payment_attempts`;

export async function reconView(c: Ctx) {
  await need(c, 'F02', 'Xem đối soát');
  const month = monthArg(c.req.query('month'));
  return c.json(await loadRecon(c, month));
}
async function loadRecon(c: Ctx, month: string): Promise<ReconView> {
  const [r, names] = await Promise.all([c.env.DB.prepare('SELECT at, by_id, result FROM recon_runs WHERE month = ?').bind(month).first<{at: number; by_id: string; result: string}>(), staffNames(c.env)]);
  const s = c.get('staff');
  return {month, canRun: has(s, 'F03'), canReport: has(s, 'F08'), run: r ? {at: r.at, by: names.get(r.by_id) ?? '(đã rời)', ...JSON.parse(r.result)} : null};
}

/** Trinh duyet doc tep, chi gui len ma giao dich va so tien: thong tin the va khach trong tep khong roi may. */
export async function runRecon(c: Ctx) {
  await need(c, 'F03', 'Đối soát tệp VNPAY');
  const b = await body(c);
  const month = monthArg(b.month);
  if (!Array.isArray(b.rows) || !b.rows.length) throw new AdminError('Tệp không có giao dịch nào.');
  if (b.rows.length > ROWS_MAX) throw new AdminError(`Tệp quá ${ROWS_MAX.toLocaleString('vi-VN')} dòng, hãy tách theo tuần.`);
  const file = new Map<string, number>();
  let dup = 0;
  for (const x of b.rows as {ref?: unknown; amount?: unknown}[]) {
    const ref = String(x?.ref ?? '');
    const amount = Number(x?.amount);
    if (!/^[\w-]{4,60}$/.test(ref) || !Number.isSafeInteger(amount) || amount <= 0) throw new AdminError('Có dòng thiếu mã giao dịch hoặc số tiền, chưa đối soát được.');
    if (file.has(ref)) dup++;
    file.set(ref, amount);
  }
  const db = c.env.DB;
  const [a, z] = monthRange(month);
  const ours = new Map((await db.prepare(`${PAY} WHERE paid_at >= ? AND paid_at < ?`).bind(a, z).all<Pay>()).results.map(p => [p.txn_ref, p]));
  // Ma trong tep ma ngoai thang nay hoac chua ghi thu
  const extra = new Map<string, Pay>();
  const rest = [...file.keys()].filter(r => !ours.has(r));
  for (let i = 0; i < rest.length; i += 90) {
    const part = rest.slice(i, i + 90);
    for (const p of (await db.prepare(`${PAY} WHERE txn_ref IN (${part.map(() => '?').join(',')})`).bind(...part).all<Pay>()).results) extra.set(p.txn_ref, p);
  }
  const mk = (): ReconList => ({n: 0, vnd: 0, rows: []});
  const add = (l: ReconList, ref: string, vnd: number, note = '') => { l.n++; l.vnd += vnd; if (l.rows.length < LIST_MAX) l.rows.push({ref, vnd, note}); };
  const [match, noUs, noVnp, diff] = [mk(), mk(), mk(), mk()];
  for (const [ref, amount] of file) {
    const p = ours.get(ref) ?? extra.get(ref);
    if (!p) add(noUs, ref, amount, 'Solsong không có mã này');
    else if (!p.paid_at) add(noUs, ref, amount, 'Solsong chưa ghi thu');
    else if (p.amount_vnd !== amount) add(diff, ref, amount, `Solsong ghi ${p.amount_vnd.toLocaleString('vi-VN')}₫`);
    else match.n++, match.vnd += amount;
  }
  let sim = 0;
  for (const p of ours.values()) {
    if (p.sim) sim++;
    else if (!file.has(p.txn_ref)) add(noVnp, p.txn_ref, p.amount_vnd);
  }
  const s = c.get('staff');
  await audit(c, {perm: 'F03', action: 'Đối soát tệp VNPAY', target: month, to: `khớp ${match.n}, thiếu ở Solsong ${noUs.n}, thiếu ở VNPAY ${noVnp.n}, lệch tiền ${diff.n}`});
  await db.prepare('INSERT INTO recon_runs (month, at, by_id, result) VALUES (?, ?, ?, ?) ON CONFLICT(month) DO UPDATE SET at = excluded.at, by_id = excluded.by_id, result = excluded.result')
    .bind(month, Date.now(), s.id, JSON.stringify({match, noUs, noVnp, diff, sim, dup})).run();
  return c.json(await loadRecon(c, month));
}

export async function monthReport(c: Ctx) {
  await need(c, 'F08', 'Xuất báo cáo tháng');
  const month = monthArg(c.req.query('month'));
  const env = c.env;
  const [a, z] = monthRange(month);
  const end = Math.min(z, Date.now() + 1);
  const [paid, back, items, ai] = await Promise.all([
    env.DB.prepare('SELECT COALESCE(SUM(amount_vnd), 0) AS vnd, COUNT(*) AS n FROM payment_attempts WHERE paid_at >= ? AND paid_at < ?').bind(a, z).first<{vnd: number; n: number}>(),
    env.DB.prepare("SELECT COALESCE(SUM(amount_vnd), 0) AS vnd, COUNT(*) AS n FROM refund_requests WHERE status = 'done' AND closed_at >= ? AND closed_at < ?").bind(a, z).first<{vnd: number; n: number}>(),
    env.DB.prepare('SELECT i.product_id AS id, SUM(i.unit_amount_vnd * i.quantity) AS vnd, COUNT(*) AS n FROM payment_attempts p JOIN payment_items_all i ON i.payment_id = p.payment_id WHERE p.paid_at >= ? AND p.paid_at < ? GROUP BY i.product_id ORDER BY vnd DESC').bind(a, z).all<{id: string; vnd: number; n: number}>(),
    aiCost(env, a, end),
  ]);
  const fixed = await fixedCosts(env, a, end, paid!.vnd);
  const aiVnd = Math.round(ai.total * USD_VND);
  const profit = paid!.vnd - back!.vnd - aiVnd - fixed.reduce((n, f) => n + (f.vnd ?? 0), 0);
  await audit(c, {perm: 'F08', action: 'Xuất báo cáo tháng', target: month});
  return csv(c, `bao-cao-${month}`, ['Khoản', 'Số tiền (đồng)', 'Ghi chú'], [
    ['Doanh thu', paid!.vnd, `${paid!.n} giao dịch`],
    ...items.results.map(i => [`  ${PRODUCT_LABEL[i.id] ?? i.id}`, i.vnd, `${i.n} lượt mua`]),
    ['Hoàn tiền', 0 - back!.vnd, `${back!.n} khoản`],
    ['Chi phí AI', 0 - aiVnd, `$${ai.total.toFixed(2)}, 1 USD = ${USD_VND.toLocaleString('vi-VN')}đ`],
    ...ai.rows.map(r => [`  ${r.label}`, 0 - Math.round(r.usd * USD_VND), `$${r.usd.toFixed(2)}`]),
    ...fixed.map(f => [f.label, f.vnd === null ? '' : 0 - f.vnd, f.vnd === null ? 'Chưa nhập' : f.part ? 'Mới nhập một phần' : '']),
    ['Lợi nhuận tạm tính', profit, end < z ? 'Tháng chưa hết' : ''],
  ]);
}
