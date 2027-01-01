// Tro ly ho tro khach: lay du lieu cua dung tai khoan dang chat, hoi AI (luat va tai lieu o support.ts), luu doan chat 30 ngay.
// The giao dich/bai hat va noi dung dien san cho khieu nai do code dung tu database; AI chi chon ma nao can hien.
import {CLAIM_ISSUES} from '../shared/claims';
import {type ClaimPrefill, SUPPORT_DAILY, SUPPORT_KEEP_DAYS, SUPPORT_TEXT_MAX, type SupportAct, type SupportCard, type SupportMeta, type SupportMsg, type SupportThread} from '../shared/support';
import guide1 from '../content/support/1-gioi-thieu.md';
import guide2 from '../content/support/2-huong-dan.md';
import guide3 from '../content/support/3-tra-soat.md';
import {errorClass} from './admin/orders';
import {paymentRows, PRODUCT_LABEL} from './admin/payments';
import {sha256, type User} from './auth';
import {askLlm} from './llm';
import {type Env, type OrderRow, regensMax} from './pipeline';
import {vnDay} from './spend';
import {parseSupport, songCode, supportSystem, type SupportAccount, type SupportReply, supportUser, vnd, vnTime} from './support';

const DAY = 86400_000;
/** Tran chung cho khach chua dang nhap tren mot dia chi mang: xoa cookie khong duoc them luot. De rong vi mang di dong dung chung IP. */
const GUEST_IP_DAILY = 60;
const MAX_SONGS = 10;
const MAX_PAYMENTS = 15;
const SHOW = 40;

export class SupportError extends Error {
  constructor(message: string, readonly status: 400 | 429 | 502, readonly limit = false) {
    super(message);
  }
}

/** Tai lieu cho AI doc. Sau nay tai lieu dai thi chon doan lien quan theo `question` ngay tai day. */
const loadDocs = (_question: string): string[] => [guide1, guide2, guide3];

/** Bo so the, so dien thoai, email khoi cau hoi truoc khi luu va gui AI. */
export const mask = (s: string) => s
  .replace(/[^\s@<>()]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
  .replace(/(?<![\w])\d(?:[ .-]?\d){12,18}(?![\w])/g, '[số thẻ]')
  .replace(/(?<![\w])(?:\+?84|0)(?:[ .-]?\d){9}(?![\w])/g, '[số điện thoại]');

// ── Du lieu tai khoan ──
type SongRow = Pick<OrderRow, 'id' | 'created_at' | 'error' | 'title' | 'unlocked_at' | 'dl_paid' | 'karaoke_paid' | 'acoustic' | 'regens' | 'slideshow' | 'sing_video' | 'email_status' | 'bonus_regens'> & {stage: string; cancelled_at: number | null; replaced_by: string | null};
const NO_TITLE = 'Bài chưa có tên';
const STAGE: Record<string, string> = {lyrics: 'Đang viết lời', producer: 'Đang phổ nhạc', voice: 'Đang đổi sang giọng của khách', ready: 'Xong', deleted: 'Đã xoá'};
const MAIL: Record<string, string> = {sent: 'đã gửi', failed: 'gửi lỗi', unconfigured: 'gửi lỗi', skipped: 'không gửi'};
/** Trang thai giao dich trong admin -> cau cho khach. */
const PAY_TEXT: Record<string, string> = {'Mới tạo': 'Đang chờ', 'Chờ cổng': 'Đang chờ', 'Thất bại': 'Thất bại, chưa thu tiền', 'Huỷ': 'Đã huỷ, chưa thu tiền', 'Hết hạn': 'Hết hạn, chưa thu tiền', 'Đang hoàn': 'Đang xử lý hoàn tiền'};

const json = <T,>(s: string | null | undefined): T | null => {
  try {
    return s ? (JSON.parse(s) as T) : null;
  } catch {
    return null;
  }
};
/** Khong dua ten nha cung cap hay ly do noi bo (vd vi het tien) ra khach. */
function failText(error: string | null): string {
  const k = errorClass(error);
  return k === 'nội dung bị chặn' ? 'nội dung chưa phù hợp' : k === 'nhà cung cấp quá giờ' ? 'tạo quá lâu nên dừng' : 'lỗi kỹ thuật phía Solsong';
}
const songState = (r: SongRow) => (r.cancelled_at ? 'Đã huỷ' : r.stage === 'failed' ? `Tạo lỗi: ${failText(r.error)}` : STAGE[r.stage] ?? 'Đang xử lý');

function extras(r: SongRow): string[] {
  const out: string[] = [];
  const ac = json<{status?: string}>(r.acoustic)?.status;
  if (ac) out.push(`Bản acoustic: ${ac === 'ready' ? 'xong' : ac === 'failed' ? 'lỗi' : 'đang thu'}`);
  const sing = json<{shoot?: {stage?: string; startedAt?: number}}>(r.sing_video)?.shoot;
  if (sing?.stage) out.push(`Video bạn hát: ${sing.stage === 'ready' ? 'xong' : sing.stage === 'failed' ? 'quay lỗi' : `đang quay${sing.startedAt ? `, bắt đầu lúc ${vnTime(sing.startedAt)}` : ''}`}`);
  const slides = Object.values(json<{videos?: Record<string, {status?: string}>}>(r.slideshow)?.videos ?? {}).map(v => v.status);
  if (slides.length) out.push(`Video ảnh kỷ niệm: ${slides.some(s => s !== 'ready' && s !== 'failed') ? 'đang dựng' : slides.includes('ready') ? 'xong' : 'dựng lỗi'}`);
  return out;
}

type Found = {orderId: string; card: SupportCard; /** Mot cau ke lai su viec, de dien vao khieu nai. */ fact: string};
type Snapshot = {account: SupportAccount; /** Ma AI duoc chon (ma giao dich, b1, b2...) -> the. */ found: Map<string, Found>};

export async function snapshot(env: Env, user: User): Promise<Snapshot> {
  const mine = '(SELECT id FROM orders WHERE owner_email = ?)';
  const [{results: rows}, pays, ents, refunds, claims] = await Promise.all([
    env.DB.prepare(`SELECT id, created_at, stage, error, title, unlocked_at, dl_paid, karaoke_paid, acoustic, regens, slideshow, sing_video, email_status, bonus_regens, cancelled_at, replaced_by
      FROM orders WHERE owner_email = ? ORDER BY created_at DESC LIMIT 100`).bind(user.email).all<SongRow>(),
    paymentRows(env, `p.order_id IN ${mine}`, [user.email]),
    env.DB.prepare(`SELECT order_id, product_id, payment_id FROM entitlements_all WHERE order_id IN ${mine}`).bind(user.email).all<{order_id: string; product_id: string; payment_id: string}>(),
    env.DB.prepare(`SELECT p.txn_ref, r.status, r.amount_vnd, r.closed_at FROM refund_requests r JOIN payment_attempts p ON p.payment_id = r.payment_id
      WHERE r.status IN ('done','sent') AND p.order_id IN ${mine} ORDER BY r.created_at`).bind(user.email).all<{txn_ref: string; status: string; amount_vnd: number; closed_at: number | null}>(),
    env.DB.prepare('SELECT id, issue, status, assignee, order_id, created_at FROM claims WHERE user_email = ?1 OR email = ?1 ORDER BY created_at DESC LIMIT 5').bind(user.email)
      .all<{id: string; issue: string; status: string; assignee: string | null; order_id: string | null; created_at: number}>(),
  ]);
  const title = new Map(rows.map(r => [r.id, r.title ?? NO_TITLE]));
  const nameOf = (id: string | null) => (id ? title.get(id) ?? 'Bài cũ' : '');
  const found: Snapshot['found'] = new Map();

  const alive = rows.filter(r => r.stage !== 'deleted' && !r.replaced_by);
  const songs = alive.slice(0, MAX_SONGS).map((r, i) => {
    const got = new Map(ents.results.filter(e => e.order_id === r.id).map(e => [e.product_id, e.payment_id === 'gift']));
    const old = {song: r.unlocked_at, download: r.dl_paid, karaoke: r.karaoke_paid, acoustic: r.acoustic};
    const products = Object.keys(PRODUCT_LABEL).filter(p => got.has(p) || old[p as keyof typeof old]).map(p => `${PRODUCT_LABEL[p]}${got.get(p) ? ' (được tặng)' : ''}`);
    const state = songState(r);
    const used = (json<{status: string}[]>(r.regens) ?? []).filter(x => x.status !== 'failed').length;
    const tone = r.stage === 'ready' ? 'ok' : r.cancelled_at ? 'off' : r.stage === 'failed' ? 'bad' : 'wip';
    found.set(songCode(i), {
      orderId: r.id,
      card: {label: 'BÀI HÁT', title: title.get(r.id)!, rows: [['Tạo lúc', vnTime(r.created_at)], ['Gói', products.join(', ') || 'Chưa mở khoá']], status: {tone, text: state}},
      fact: `Bài “${title.get(r.id)}”, tạo lúc ${vnTime(r.created_at)}, trạng thái: ${state}.`,
    });
    return {title: title.get(r.id)!, createdAt: r.created_at, state, unlockedAt: r.unlocked_at, products, regensLeft: r.unlocked_at ? Math.max(0, regensMax(r) - used) : null,
      mail: MAIL[r.email_status] ?? (r.stage === 'ready' ? 'chờ gửi' : 'chờ bài xong'), videos: extras(r)};
  });

  const payments = pays.slice(0, MAX_PAYMENTS).map(p => {
    const missing = p.paidAt && p.missing.length ? p.missing : [];
    const review = p.status.text === 'Cần đối soát';
    const status = PAY_TEXT[p.status.text] ?? p.status.text;
    const back = refunds.results.filter(r => r.txn_ref === p.ref).at(-1);
    const shown = missing.length ? 'Đã thu, chưa mở gói' : status;
    const song = nameOf(p.orderId);
    found.set(p.ref, {
      orderId: p.orderId,
      card: {
        label: `GIAO DỊCH · ${p.ref}`, title: song,
        rows: [['Gói', p.items.join(', ')], ['Số tiền', vnd(p.amount)], p.paidAt ? ['Thanh toán', vnTime(p.paidAt)] : ['Tạo lúc', vnTime(p.createdAt)]],
        status: {tone: missing.length || review ? 'bad' : p.status.tone === 'ok' || p.status.tone === 'info' ? 'ok' : p.status.tone === 'warn' ? 'wip' : 'off', text: shown},
      },
      fact: `Giao dịch ${p.ref}: gói ${p.items.join(', ')} cho bài “${song}”, số tiền ${vnd(p.amount)}, ${p.paidAt ? `thanh toán lúc ${vnTime(p.paidAt)}` : `tạo lúc ${vnTime(p.createdAt)}`}, trạng thái: ${shown}.`,
    });
    return {ref: p.ref, song, amount: p.amount, items: p.items, status, createdAt: p.createdAt, paidAt: p.paidAt,
      note: missing.length ? `đã thu nhưng chưa mở gói ${missing.join(', ')}` : review && p.issue?.startsWith('Nghi trả trùng') ? 'nghi trả trùng: gói này đã trả ở lượt khác' : review ? 'tiền về sau khi lượt thanh toán đã đóng' : undefined,
      refund: back ? {text: back.status === 'done' ? `đã hoàn ${vnd(back.amount_vnd)}` : `đã gửi lệnh hoàn ${vnd(back.amount_vnd)}, chờ ngân hàng`, at: back.closed_at} : undefined};
  });

  return {
    account: {
      name: user.name, joinedAt: user.createdAt, songs, payments, olderSongs: alive.length - songs.length, olderPayments: pays.length - payments.length,
      claims: claims.results.map(k => ({id: k.id, issue: k.issue, song: nameOf(k.order_id) || undefined, createdAt: k.created_at, status: k.status === 'closed' ? 'Đã đóng' : k.assignee ? 'Đang xử lý' : 'Đã nhận, chờ xử lý'})),
    },
    found,
  };
}

/** Bien lua chon cua AI thanh the va nut. Ma khong co trong du lieu cua khach thi bo. */
export function dress(r: SupportReply, found: Snapshot['found'], question: string, signedIn: boolean): SupportMeta {
  const hit = found.get(r.card);
  const open: SupportAct[] = hit ? [{kind: 'song', label: 'Mở bài', orderId: hit.orderId}] : [];
  let acts: SupportAct[] = [];
  let claim: ClaimPrefill | undefined;
  if (r.button === 'login' && !signedIn) acts = [{kind: 'login', label: 'Đăng nhập'}];
  if (r.button === 'create') acts = [{kind: 'create', label: 'Tạo bài hát cùng mình'}];
  if (r.button === 'songs') acts = open.length ? open : [signedIn ? {kind: 'songs', label: 'Bài hát của bạn'} : {kind: 'login', label: 'Đăng nhập'}];
  if (r.button === 'account') acts = [signedIn ? {kind: 'account', label: 'Trang tài khoản'} : {kind: 'login', label: 'Đăng nhập'}];
  if (r.button === 'claim') {
    acts = [{kind: 'claim', label: 'Gửi khiếu nại'}, ...open];
    claim = {issue: CLAIM_ISSUES.service.includes(r.issue) ? r.issue : '', orderId: hit?.orderId ?? '', description: [question, hit?.fact].filter(Boolean).join('\n\n')};
  }
  return {...(hit && {card: hit.card}), ...(acts.length && {acts}), ...(claim && {claim})};
}

// ── Luot hoi va doan chat ──
export type Who = {user: User | null; /** Ma trong cookie cua khach chua dang nhap. */ guest: string | null; ip: string | null};
const keyOf = (w: Who) => (w.user ? w.user.email : w.guest ? `g:${w.guest}` : null);
const limitOf = (w: Who) => (w.user ? SUPPORT_DAILY.user : SUPPORT_DAILY.guest);
const LIMIT = 'Bạn đã hỏi hết lượt hôm nay. Mai bạn hỏi tiếp được, hoặc gửi cho nhân viên ngay bây giờ.';
/** IPv6: ca nha dung chung 4 nhom dau. */
const ipKey = async (ip: string) => `ip:${(await sha256(`support|${vnDay()}|${ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip}`)).slice(0, 32)}`;

/** Tru luot truoc khi hoi AI (hai cau gui cung luc van dem dung). Tra ve ham hoan luot khi AI hong, va ham tru them. */
export async function takeTurn(env: Env, w: Who, prefix: string, max: {user: number; guest: number; ip: number}, limitText: string): Promise<{left: number; giveBack: () => Promise<unknown>; add: (n: number) => Promise<unknown>}> {
  const day = vnDay();
  const keys: [string, number][] = [[prefix + keyOf(w)!, w.user ? max.user : max.guest]];
  if (!w.user && w.ip) keys.push([prefix + (await ipKey(w.ip)), max.ip]);
  const res = await env.DB.batch<{n: number}>(keys.map(([k]) => env.DB.prepare('INSERT INTO support_usage (day, key, n) VALUES (?, ?, 1) ON CONFLICT(day, key) DO UPDATE SET n = n + 1 RETURNING n').bind(day, k)));
  const giveBack = () => env.DB.batch(keys.map(([k]) => env.DB.prepare('UPDATE support_usage SET n = n - 1 WHERE day = ? AND key = ? AND n > 0').bind(day, k)));
  const add = (n: number) => env.DB.batch(keys.map(([k]) => env.DB.prepare('UPDATE support_usage SET n = n + ? WHERE day = ? AND key = ?').bind(n, day, k)));
  const left = Math.min(...keys.map(([, max], i) => max - res[i].results[0].n));
  if (left < 0) {
    await giveBack();
    throw new SupportError(limitText, 429, true);
  }
  return {left, giveBack, add};
}

type MsgRow = {id: string; role: 'khach' | 'tro_ly'; text: string; meta: string | null; created_at: number};
const history = async (env: Env, who: string, n: number) =>
  (await env.DB.prepare('SELECT id, role, text, meta, created_at FROM support_messages WHERE who = ? AND created_at > ? ORDER BY created_at DESC LIMIT ?').bind(who, Date.now() - SUPPORT_KEEP_DAYS * DAY, n).all<MsgRow>()).results.reverse();
const toMsg = (r: MsgRow): SupportMsg => ({...json<SupportMeta>(r.meta), id: r.id, mine: r.role === 'khach', text: r.text, at: r.created_at});

export async function supportThread(env: Env, w: Who): Promise<SupportThread> {
  const key = keyOf(w);
  if (!key) return {messages: [], left: SUPPORT_DAILY.guest};
  const [rows, used] = await Promise.all([
    history(env, key, SHOW),
    env.DB.prepare('SELECT n FROM support_usage WHERE day = ? AND key = ?').bind(vnDay(), key).first<{n: number}>(),
  ]);
  return {messages: rows.map(toMsg), left: Math.max(0, limitOf(w) - (used?.n ?? 0))};
}

export async function askSupport(env: Env, w: Who, raw: unknown): Promise<SupportThread> {
  const key = keyOf(w);
  const question = mask(typeof raw === 'string' ? raw.trim().slice(0, SUPPORT_TEXT_MAX) : '');
  if (!key || !question) throw new SupportError('Bạn nhập câu hỏi giúp nhé.', 400);
  const {left, giveBack} = await takeTurn(env, w, '', {...SUPPORT_DAILY, ip: GUEST_IP_DAILY}, LIMIT);
  const asked = Date.now();
  let reply: SupportReply | null = null;
  let snap: Snapshot;
  try {
    const [past, s] = await Promise.all([history(env, key, 9), w.user ? snapshot(env, w.user) : {account: null, found: new Map()}]);
    snap = s;
    const turns = [...past.map(m => ({from: m.role, text: m.text})), {from: 'khach' as const, text: question}];
    const out = await askLlm(env, 'support', {system: supportSystem(loadDocs(question)), user: supportUser(snap.account, turns, asked)});
    reply = parseSupport(out.text);
    if (!reply) throw new Error('AI trả sai khuôn');
  } catch (e) {
    await giveBack();
    console.warn('support_failed', e instanceof Error ? e.message : String(e));
    throw new SupportError('Chưa gửi được câu hỏi.', 502);
  }
  const rows: MsgRow[] = [
    {id: crypto.randomUUID(), role: 'khach', text: question, meta: null, created_at: asked},
    {id: crypto.randomUUID(), role: 'tro_ly', text: reply.reply, meta: JSON.stringify(dress(reply, snap.found, question, !!w.user)), created_at: Math.max(Date.now(), asked + 1)},
  ];
  await env.DB.batch(rows.map(r => env.DB.prepare('INSERT INTO support_messages (id, who, role, text, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(r.id, key, r.role, r.text, r.meta, r.created_at)));
  return {messages: rows.map(toMsg), left};
}

/** Cron: bo doan chat qua 30 ngay va so dem cu. */
export const sweepSupport = (env: Env) => env.DB.batch([
  env.DB.prepare('DELETE FROM support_messages WHERE created_at < ?').bind(Date.now() - SUPPORT_KEEP_DAYS * DAY),
  env.DB.prepare('DELETE FROM support_usage WHERE day < ?').bind(vnDay(Date.now() - 2 * DAY)),
]).then(() => {}, () => {});
