// So tong hop: dau trang chu, Ket qua tai chinh, Bao cao, Chi phi tung don. Chi tinh tu du lieu da co; cho nao chua do thi noi ro.
import type {BudgetView, CostRow, MoneyView, ProductProfit, Overview, StatsBy, StatsView} from '../../shared/admin';
import {DUE_MIN} from '../../shared/admin';
import type {Env, OrderRow} from '../pipeline';
import {readState} from '../singVideo';
import {vnDay} from '../spend';
import {fixedCosts} from './bills';
import {audit, csv, type Ctx, has, need, type Staff} from './guard';
import {FAILED, IS_VIDEO, LIVE, SING_FAILED, UNDELIVERED, WORKING} from './orders';
import {moneyKpis, periodDays, periodStart, PRODUCT_LABEL} from './payments';

const DAY = 86400_000;
const VN = 7 * 3600_000;
const one = async <T extends object>(env: Env, sql: string, ...args: unknown[]) => (await env.DB.prepare(sql).bind(...args).first<T>())!;
const SING_COST = "COALESCE(json_extract(o.sing_video, '$.cost'), 0)";
/** Tien chi ghi theo ngay, khong gan vao don: phai lay tu so chi tieu. */
const DAILY = "('llm','support','compose','hear','probe','whisper','stem')";

/** Tien AI trong khoang [from, to): don tinh theo ngay tao don. */
export async function aiCost(env: Env, from: number, to: number) {
  const [o, mv, d] = await Promise.all([
    one<{music: number; sing: number}>(env, `SELECT COALESCE(SUM(o.cost_usd), 0) AS music, COALESCE(SUM(${SING_COST}), 0) AS sing FROM orders o WHERE o.created_at >= ? AND o.created_at < ?`, from, to),
    one<{usd: number}>(env, 'SELECT COALESCE(SUM(cost_usd), 0) AS usd FROM mvs WHERE created_at >= ? AND created_at < ?', from, to),
    one<{llm: number; support: number; compose: number; hear: number; probe: number; voice: number; since: string | null}>(env, `SELECT COALESCE(SUM(CASE WHEN kind = 'llm' THEN usd END), 0) AS llm, COALESCE(SUM(CASE WHEN kind = 'support' THEN usd END), 0) AS support, COALESCE(SUM(CASE WHEN kind = 'compose' THEN usd END), 0) AS compose, COALESCE(SUM(CASE WHEN kind = 'hear' THEN usd END), 0) AS hear, COALESCE(SUM(CASE WHEN kind = 'probe' THEN usd END), 0) AS probe, COALESCE(SUM(CASE WHEN kind NOT IN ('llm','support','compose','hear','probe') THEN usd END), 0) AS voice, (SELECT MIN(day) FROM api_spend) AS since
      FROM api_spend WHERE kind IN ${DAILY} AND day >= ? AND day < ?`, vnDay(from), vnDay(to - 1 + DAY)),
  ]);
  const rows = [['Tạo nhạc', o.music, 'RunningHub'], ['Quay video bạn hát', o.sing, 'RunningHub'], ['Phim ca nhạc', mv.usd, 'RunningHub'], ['Viết lời, soát ảnh', d.llm, 'OpenAI'], ['Trợ lý hỗ trợ khách', d.support, 'OpenAI'], ['Gợi ý khi tạo bài trong chat', d.compose, 'OpenAI'], ['Khách nói trong chat', d.hear, 'OpenAI'], ['Bot tự kiểm tra', d.probe, 'RunningHub, OpenAI'], ['Tách giọng, khớp lời', d.voice, 'RunningHub, OpenAI']] as const;
  return {rows: rows.filter(r => r[1] > 0).map(([label, usd, provider]) => ({label, usd, provider})), total: rows.reduce((n, r) => n + r[1], 0), since: d.since};
}

/** Tien AI tu dau thang nay (gio Viet Nam), de so voi ngan sach. */
export const monthSpend = async (env: Env): Promise<number> => (await monthCost(env)).total;
const monthCost = (env: Env, now = Date.now()) => aiCost(env, Date.parse(`${iso(now).slice(0, 7)}-01T00:00:00+07:00`), now + 1);
/** Nhu tren, kem tung khoan. `gap`: muc Nha cung cap va key ghi thieu bao nhieu vi moi bat dau ghi giua thang. */
export async function monthParts(env: Env): Promise<Pick<BudgetView, 'spent' | 'parts' | 'gap'>> {
  const now = Date.now();
  const first = `${iso(now).slice(0, 7)}-01`;
  const [m, k] = await Promise.all([monthCost(env, now), one<{usd: number}>(env, 'SELECT COALESCE(SUM(usd), 0) AS usd FROM api_spend WHERE day >= ?', first)]);
  const usd = m.total - k.usd;
  return {spent: m.total, parts: [...m.rows].sort((a, b) => b.usd - a.usd), gap: m.since && m.since > first && usd >= 0.01 ? {since: m.since, usd} : null};
}

export async function overview(env: Env, s: Staff, days: number): Promise<Overview> {
  const now = Date.now();
  const from = periodStart(days, now);
  const prev = from - days * DAY;
  const prevTo = prev + (now - from);
  const PAID = `EXISTS (SELECT 1 FROM payment_attempts p WHERE p.order_id = o.id AND p.paid_at >= ?)`;
  const [o, m, ai, u] = await Promise.all([
    has(s, 'R05') ? Promise.all([
      one<{made: number; prev: number; failed: number}>(env, `SELECT COALESCE(SUM(o.created_at >= ?1), 0) AS made, COALESCE(SUM(o.created_at < ?2), 0) AS prev, COALESCE(SUM(o.created_at >= ?1 AND ${FAILED}), 0) AS failed FROM orders o WHERE o.created_at >= ?3 AND (o.created_at >= ?1 OR o.created_at < ?2) AND o.replaced_by IS NULL`, from, prevTo, prev),
      one<{paid: number; open: number; video: number; refunded: number}>(env, `SELECT COUNT(*) AS paid, COALESCE(SUM(${UNDELIVERED} OR ${SING_FAILED}), 0) AS open, COALESCE(SUM(${IS_VIDEO}), 0) AS video,
        COALESCE(SUM(EXISTS (SELECT 1 FROM payment_attempts p WHERE p.order_id = o.id AND p.status IN ('REFUND_PENDING','PARTIALLY_REFUNDED','REFUNDED'))), 0) AS refunded FROM orders o WHERE ${PAID}`, from),
      one<{n: number}>(env, 'SELECT COUNT(DISTINCT order_id) AS n FROM payment_attempts WHERE paid_at >= ? AND paid_at < ?', prev, prevTo),
      one<{n: number}>(env, `SELECT COUNT(*) AS n FROM orders o WHERE ${WORKING}`),
    ]) : null,
    has(s, 'F08') ? moneyKpis(env, days) : null,
    has(s, 'F08') ? aiCost(env, from, now + 1) : null,
    has(s, 'R05') || has(s, 'U01') ? Promise.all([
      one<{fresh: number; prev: number}>(env, 'SELECT COALESCE(SUM(created_at >= ?1), 0) AS fresh, COALESCE(SUM(created_at < ?2), 0) AS prev FROM users WHERE created_at >= ?3', from, prevTo, prev),
      one<{paying: number; back: number}>(env, `SELECT COUNT(*) AS paying, COALESCE(SUM(n >= 2), 0) AS back FROM (SELECT o.owner_email, COUNT(DISTINCT o.id) AS n, MAX(p.paid_at) AS last FROM orders o JOIN payment_attempts p ON p.order_id = o.id
        WHERE o.owner_email IS NOT NULL AND p.status IN ${LIVE} GROUP BY o.owner_email HAVING last >= ?)`, from),
    ]) : null,
  ]);
  const fixed = m && (await fixedCosts(env, from, now + 1, m.gross));
  return {
    orders: o && {made: o[0].made, prevMade: o[0].prev, failed: o[0].failed, paid: o[1].paid, prevPaid: o[2].n, running: o[3].n, delivered: o[1].paid - o[1].open, refunded: o[1].refunded, video: o[1].video},
    money: m && ai && {revenue: m.gross, prevRevenue: m.prevGross, refunded: m.refunded, aiUsd: ai.total, fixedVnd: fixed!.reduce((n, f) => n + (f.vnd ?? 0), 0), fixedMissing: fixed!.some(f => f.vnd === null || f.part)},
    customers: u && {fresh: u[0].fresh, prevFresh: u[0].prev, returning: u[1].back, paying: u[1].paying},
  };
}

async function byProduct(env: Env, from: number) {
  const {results} = await env.DB.prepare('SELECT i.product_id AS id, COUNT(DISTINCT p.order_id) AS orders, SUM(i.unit_amount_vnd * i.quantity) AS vnd FROM payment_attempts p JOIN payment_items_all i ON i.payment_id = p.payment_id WHERE p.paid_at >= ? GROUP BY i.product_id ORDER BY vnd DESC')
    .bind(from).all<{id: string; orders: number; vnd: number}>();
  return results.map(r => ({label: PRODUCT_LABEL[r.id] ?? r.id, orders: r.orders, vnd: r.vnd}));
}

/** Tien AI trung binh moi don co mua mon do. Karaoke va video anh ghi theo ngay hoac chay tren Modal nen khong tach duoc theo don. */
async function profitOf(env: Env, from: number): Promise<ProductProfit[]> {
  const AC = "json_extract(o.acoustic, '$.cost')";
  const {results} = await env.DB.prepare(`SELECT x.id, COUNT(*) AS orders, SUM(x.vnd) AS vnd, AVG(CASE x.id WHEN 'song' THEN o.cost_usd - COALESCE(${AC}, 0) WHEN 'acoustic' THEN ${AC} WHEN 'sing' THEN ${SING_COST} WHEN 'download' THEN 0 END) AS usd
    FROM (SELECT i.product_id AS id, p.order_id AS oid, SUM(i.unit_amount_vnd * i.quantity) AS vnd FROM payment_attempts p JOIN payment_items_all i ON i.payment_id = p.payment_id WHERE p.paid_at >= ? GROUP BY i.product_id, p.order_id) x
    JOIN orders o ON o.id = x.oid GROUP BY x.id ORDER BY vnd DESC`).bind(from).all<{id: string; orders: number; vnd: number; usd: number | null}>();
  return results.map(r => ({label: PRODUCT_LABEL[r.id] ?? r.id, orders: r.orders, vnd: r.vnd, aiUsd: r.usd}));
}

export async function moneyView(c: Ctx) {
  await need(c, 'F08', 'Xem kết quả tài chính');
  const days = periodDays(c.req.query('days'));
  const from = periodStart(days);
  const [m, ai, products, songs] = await Promise.all([
    moneyKpis(c.env, days), aiCost(c.env, from, Date.now() + 1), byProduct(c.env, from),
    one<{n: number; usd: number}>(c.env, "SELECT COUNT(*) AS n, COALESCE(SUM(cost_usd), 0) AS usd FROM orders WHERE created_at >= ? AND cost_usd > 0", from),
  ]);
  return c.json({revenue: m.gross, refunded: m.refunded, ai: ai.rows, fixed: await fixedCosts(c.env, from, Date.now() + 1, m.gross), songs: songs.n, avgSongUsd: songs.n ? songs.usd / songs.n : null, products, spendFrom: ai.since} satisfies MoneyView);
}

// ── Bao cao ──
const iso = (t: number) => new Date(t + VN).toISOString();
/** Cac cot cua bieu do, cu nhat truoc: [khoa, nhan]. */
function buckets(by: StatsBy, now = Date.now()): {keys: [string, string][]; from: number; keyOf: (day: string) => string} {
  const [y, m] = [Number(iso(now).slice(0, 4)), Number(iso(now).slice(5, 7)) - 1];
  const start = (yy: number, mm: number) => Date.UTC(yy, mm, 1) - VN;
  if (by === 'day') {
    const from = periodStart(14, now);
    return {from, keyOf: d => d, keys: Array.from({length: 14}, (_, i) => { const d = iso(from + i * DAY); return [d.slice(0, 10), `${d.slice(8, 10)}/${d.slice(5, 7)}`]; })};
  }
  if (by === 'month') {
    return {from: start(y, m - 11), keyOf: d => d.slice(0, 7), keys: Array.from({length: 12}, (_, i) => { const d = iso(start(y, m - 11 + i)); return [d.slice(0, 7), `${d.slice(5, 7)}/${d.slice(2, 4)}`]; })};
  }
  const q = Math.floor(m / 3) * 3;
  const key = (d: string) => `${d.slice(0, 4)}-${Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1}`;
  return {from: start(y, q - 21), keyOf: key, keys: Array.from({length: 8}, (_, i) => { const d = iso(start(y, q - 21 + i * 3)); return [key(d), `Q${key(d).slice(5)}/${d.slice(2, 4)}`]; })};
}
const isBy = (v: string | undefined): StatsBy => (v === 'month' || v === 'quarter' ? v : 'day');
const median = (l: number[]) => (l.length ? [...l].sort((a, b) => a - b)[l.length >> 1] : null);

async function stats(env: Env, by: StatsBy): Promise<StatsView> {
  const b = buckets(by);
  const [profit, ai, waste, days, products, funnel, songs, videos] = await Promise.all([
    profitOf(env, b.from), aiCost(env, b.from, Date.now() + 1),
    one<{n: number; usd: number}>(env, "SELECT COUNT(*) AS n, COALESCE(SUM(o.cost_usd), 0) AS usd FROM orders o WHERE o.created_at >= ? AND o.stage = 'ready' AND o.unlocked_at IS NULL AND NOT EXISTS (SELECT 1 FROM payment_attempts p WHERE p.order_id = o.id AND p.paid_at IS NOT NULL)", b.from),
    env.DB.prepare(`SELECT date((paid_at + ${VN}) / 1000, 'unixepoch') AS day, order_id AS id, SUM(amount_vnd) AS vnd FROM payment_attempts WHERE paid_at >= ? GROUP BY day, order_id`).bind(b.from).all<{day: string; id: string; vnd: number}>(),
    byProduct(env, b.from),
    one<{ready: number; clicked: number; paid: number}>(env, `SELECT COUNT(*) AS ready, COALESCE(SUM(EXISTS (SELECT 1 FROM payment_attempts p WHERE p.order_id = o.id)), 0) AS clicked,
      COALESCE(SUM(EXISTS (SELECT 1 FROM payment_attempts p WHERE p.order_id = o.id AND p.paid_at IS NOT NULL)), 0) AS paid FROM orders o WHERE o.created_at >= ? AND o.stage = 'ready'`, b.from),
    env.DB.prepare('SELECT ready_at - created_at AS t FROM orders WHERE created_at >= ? AND ready_at IS NOT NULL ORDER BY created_at DESC LIMIT 5000').bind(b.from).all<{t: number}>(),
    env.DB.prepare("SELECT o.sing_video FROM orders o WHERE o.created_at >= ? AND json_extract(o.sing_video, '$.shoot.stage') = 'ready' ORDER BY o.created_at DESC LIMIT 300").bind(b.from).all<Pick<OrderRow, 'sing_video'>>(),
  ]);
  const vids = videos.results.flatMap(r => {
    const v = readState(r).shoot!;
    // Video cu khong ghi luc xong: lay luc clip cuoi quay xong, ngan hon that vai phut
    const end = v.doneAt ?? Math.max(0, ...v.cams.map(k => k.clip?.to ?? 0));
    return end > v.startedAt ? [end - v.startedAt] : [];
  });
  const times = songs.results.map(r => r.t);
  const good = times.filter(t => t <= DUE_MIN.song * 60_000).length + vids.filter(t => t <= DUE_MIN.sing * 60_000).length;
  const sum = new Map(b.keys.map(([k]) => [k, {vnd: 0, ids: new Set<string>()}]));
  for (const r of days.results) {
    const x = sum.get(b.keyOf(r.day));
    if (x) x.vnd += r.vnd, x.ids.add(r.id);
  }
  const series = b.keys.map(([k, label]) => ({label, vnd: sum.get(k)!.vnd, orders: sum.get(k)!.ids.size}));
  return {
    profit, ai: {usd: ai.total, vnd: series.reduce((n, x) => n + x.vnd, 0), orders: new Set(days.results.map(r => r.id)).size, wasteUsd: waste.usd, wasteSongs: waste.n},
    by, products, funnel, series,
    speed: {songMs: median(times), songs: times.length, videoMs: median(vids), videos: vids.length, onTime: times.length + vids.length ? good / (times.length + vids.length) : null},
  };
}
export async function statsView(c: Ctx) {
  await need(c, 'R05', 'Xem báo cáo');
  return c.json(await stats(c.env, isBy(c.req.query('by'))));
}
export async function exportStats(c: Ctx) {
  await need(c, 'R05', 'Xuất CSV báo cáo');
  const v = await stats(c.env, isBy(c.req.query('by')));
  await audit(c, {perm: 'R05', action: 'Xuất CSV báo cáo'});
  return csv(c, 'doanh-thu', ['Kỳ', 'Doanh thu (đồng)', 'Đơn trả tiền'], v.series.map(x => [x.label, x.vnd, x.orders]));
}

export async function costView(c: Ctx) {
  await need(c, 'R06', 'Xem chi phí từng đơn');
  const {results} = await c.env.DB.prepare(`SELECT o.id, o.created_at AS at, ${IS_VIDEO} AS video_kind, o.cost_usd AS music, ${SING_COST} AS video, (SELECT COALESCE(SUM(p.amount_vnd), 0) FROM payment_attempts p WHERE p.order_id = o.id AND p.paid_at IS NOT NULL) AS paid
    FROM orders o WHERE o.created_at >= ? AND o.cost_usd + ${SING_COST} > 0 ORDER BY o.cost_usd + ${SING_COST} DESC LIMIT 50`).bind(periodStart(periodDays(c.req.query('days')))).all<Omit<CostRow, 'kind'> & {video_kind: number}>();
  return c.json(results.map(({video_kind, ...r}) => ({...r, kind: video_kind ? 'video' : 'music'}) satisfies CostRow));
}
