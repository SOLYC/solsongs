// Tu kiem tra cua worker cho watchdog (src/watchdog). Chi worker khac trong cung account goi duoc, qua service binding.
import {loadCompare} from './compare';
import {WorkerEntrypoint} from 'cloudflare:workers';
import {pickAddress, walkAddress} from '../shared/address';
import {EMPTY_ANSWERS, type Answers} from '../shared/catalog';
import type {Board, DayStats, HealthApi, HealthCheck, HealthGroup, OpenAiSpend, ProbeState, Release, Compare, TroubleOrder, VersionInfo} from '../shared/health';
import {type BotView, DEFAULT_SETTINGS, parseSettings, type WatchPlan} from '../shared/watchSettings';
import {checkGmailLogin} from './gmailSmtp';
import {viaOpenAI, viaRunningHub} from './llm';
import {paymentConfig} from './payment';
import {createOrder, type Env, getRow, validateAnswers} from './pipeline';
import {deletePrefix, ORDER_PREFIXES} from './privacy';
import {isBalanceError, LlmError, walletUsd} from './runninghub';
import {lastShort} from './wallet';
import {mockLogin} from './admin/access';
import {monthSpend} from './admin/reports';
import {vnDay} from './spend';

/** Chu cua bai hat thu: khong phai tai khoan that, de loc khoi thong ke va xoa dung bai. */
export const PROBE_OWNER = 'watchdog@solsong.invalid';
const MIN = 60_000;
const DAY = 1440 * MIN;
/** Don chay lau hon the nay la ket. */
const STUCK = 30 * MIN;
/** Khach da tra xong ma qua lau nay chua co IPN thi coi la mat. */
const IPN_WAIT = 10 * MIN;

/** Duoi muc nay thi ngay ca bai hat cung sap khong tao duoc. */
export const SONG_MIN_USD = 2;

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

const EMPTY = 'hết tiền trong ví';
/** Loi cua nha cung cap -> mot cau ngan. Khong tra nguyen van: loi goc co the kem noi dung don. */
export function reason(e: unknown): string {
  const m = e instanceof LlmError && e.status ? `${e.status} ${text(e)}` : text(e);
  if (isBalanceError(new Error(m)) || /insufficient_quota|exceeded your current quota|no credits remaining|hết tiền/i.test(m)) return EMPTY;
  if (/security audit|moderation|kiểm duyệt/i.test(m)) return 'nội dung bị từ chối';
  if (/\(535\)/.test(m)) {
    const code = /\b5\.7\.\d+/.exec(m)?.[0];
    return `Gmail từ chối đăng nhập (535), kiểm tra App Password${code ? `, mã Google ${code}` : ''}`;
  }
  if (/\b401\b|invalid.{0,10}key|unauthorized/i.test(m)) return 'key sai hoặc đã bị thu hồi (401)';
  if (/\b403\b/.test(m)) return 'bị chặn (403)';
  if (/\b429\b|busy|quá tải/i.test(m)) return 'quá tải';
  const s = /\b5\d\d\b/.exec(m);
  if (s) return `lỗi máy chủ (${s[0]})`;
  if (/quá \d+ giây|timeout|timed out|aborted/i.test(m)) return 'không trả lời kịp';
  if (/JSON|AI không trả lời|hết token/i.test(m)) return 'AI trả lời hỏng';
  return 'lỗi khác';
}

async function within<T>(sec: number, run: () => Promise<T>): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([run(), new Promise<never>((_, no) => (t = setTimeout(() => no(new Error(`quá ${sec} giây`)), sec * 1000)))]);
  } finally {
    clearTimeout(t);
  }
}

type Result = Partial<Pick<HealthCheck, 'ok' | 'soft' | 'now' | 'note' | 'again'>> | void;
async function one(key: string, label: string, run: () => Promise<Result>, sec = 20): Promise<HealthCheck> {
  try {
    return {key, label, ok: true, ...(await within(sec, run))};
  } catch (e) {
    return {key, label, ok: false, note: reason(e)};
  }
}

const missing = (name: string): Result => ({ok: false, now: true, note: `chưa đặt ${name}`});

const MAIL_KEY = 'health/mail';
/** Lan thu Gmail gan nhat cua cron. `v`: ma phien ban luc thu, doi key hay deploy thi phai thu lai. */
type MailCheck = {v: string; at: number; error: string | null};
/** Tot thi 15 phut thu lai, hong thi 5 phut. Bot chi tin ket qua chua qua 20 phut. */
const MAIL_EVERY = 15 * MIN;
const MAIL_RETRY = 5 * MIN;
const MAIL_FRESH = 20 * MIN;

/**
 * Cron tu dang nhap Gmail (khong gui thu) roi ghi ket qua cho watchdog doc. Watchdog goi Health tu cho chay cua Durable Object;
 * Google co the tu choi rieng cho do trong khi web van gui duoc, nen phai thu o dung noi web gui thu.
 */
export async function sweepMail(env: Env) {
  const user = env.SMTP_GMAIL_USER?.trim();
  const password = env.SMTP_GMAIL_APP_PASSWORD;
  if (!user || !password) return;
  try {
    const v = env.CF_VERSION?.id ?? '';
    const last = await env.BLOBS.get<MailCheck>(MAIL_KEY, 'json');
    if (last?.v === v && Date.now() - last.at < (last.error ? MAIL_RETRY : MAIL_EVERY)) return;
    const login = () => within(20, () => checkGmailLogin(user, password)).then(() => null, text);
    // Loi thoang qua: thu lai mot lan truoc khi ghi la hong
    const error = (await login()) && (await login());
    if (error) console.error('gmail login check failed (cron):', error);
    await env.BLOBS.put(MAIL_KEY, JSON.stringify({v, at: Date.now(), error} satisfies MailCheck));
  } catch (e) {
    console.error('gmail check:', text(e));
  }
}

/** Lan cron dang nhap Gmail gan nhat co duoc khong; null: chua ro (chua dat, hoac cron im qua lau). */
export async function mailboxOk(env: Env): Promise<boolean | null> {
  const last = await env.BLOBS.get<MailCheck>(MAIL_KEY, 'json').catch(() => null);
  return last && Date.now() - last.at < MAIL_FRESH ? !last.error : null;
}

const GROUPS: Record<HealthGroup, (env: Env) => Promise<HealthCheck>[]> = {
  data: env => [
    one('db', 'Database', async () => void (await env.DB.prepare('SELECT id FROM orders LIMIT 1').first())),
    one('kv', 'Kho nhạc và ảnh', async () => void (await env.BLOBS.list({limit: 1}))),
    one('vnpay', 'Cổng VNPAY', async () => {
      const pay = paymentConfig(env as unknown as Record<string, unknown>);
      if (pay.simulated) return {note: 'thanh toán giả lập, không qua cổng'};
      // Thieu cau hinh thi muc "Thanh toán" da bao
      if (!pay.config) return {note: 'chưa cấu hình'};
      // Mo trang tra tien khong kem don: cong con song thi chuyen sang trang bao loi cua no, khong tao giao dich nao
      const r = await fetch(pay.config.paymentUrl, {redirect: 'manual', signal: AbortSignal.timeout(15_000)}).catch(() => null);
      await r?.body?.cancel();
      if (!r) return {ok: false, note: 'không kết nối được'};
      if (r.status >= 500) return {ok: false, note: `lỗi máy chủ (${r.status})`};
    }),
  ],

  keys: env => [
    one('gmail', 'Gửi email (Gmail)', async () => {
      const user = env.SMTP_GMAIL_USER?.trim();
      if (!user || !env.SMTP_GMAIL_APP_PASSWORD) return missing('tài khoản Gmail');
      const web = await env.BLOBS.get<MailCheck>(MAIL_KEY, 'json');
      if (web && Date.now() - web.at < MAIL_FRESH) {
        // Vua deploy hay doi key, cron chua kip thu tren ban nay: tam dung ket qua truoc roi xem lai ngay.
        // Khong tu dang nhap tu day, Google co the tu choi rieng cho nay
        const again = web.v !== (env.CF_VERSION?.id ?? '');
        return web.error ? {ok: false, note: reason(new Error(web.error)), again} : {again, ...(again && {note: 'đang chờ web thử lại trên bản mới'})};
      }
      // Cron im qua lau hoac chua chay lan nao: thu thang tu day
      await checkGmailLogin(user, env.SMTP_GMAIL_APP_PASSWORD).catch(e => {
        console.error('gmail login check failed:', e instanceof Error ? e.message : String(e));
        throw e;
      });
    }),
    one('wallet', 'Ví RunningHub', async () => {
      const [usd, {settings: c}, short] = await Promise.all([walletUsd(env.RUNNINGHUB_API_KEY), loadBot(env), lastShort(env)]);
      const left = `còn $${usd.toFixed(2)}`;
      if (usd < SONG_MIN_USD) return {ok: false, now: true, note: `${left}, khách sắp hoặc đã không tạo được bài`};
      if (short && usd < short.need) return {ok: false, now: true, note: `${left}, vừa phải dừng một video bạn hát vì cần khoảng $${Math.ceil(short.need)}`};
      if (usd < c.walletEmpty) return {ok: false, now: true, note: `${left}, sắp không đủ quay video bạn hát`};
      if (usd < c.walletLow) return {ok: false, soft: true, now: true, note: `${left}, nên nạp thêm`};
      return {note: left};
    }),
    // Hai muc rieng de nhom nhan mot tin o 80% va mot tin nua o 100%
    ...([['budget', 'Ngân sách AI tháng này', 0.8, 1], ['budget-full', 'Vượt ngân sách AI tháng', 1, Infinity]] as const).map(([key, label, from, to]) => one(key, label, async () => {
      const [{settings: {budget}}, spent] = await Promise.all([loadBot(env), monthSpend(env)]);
      if (!budget) return {note: 'chưa đặt ngân sách'};
      const note = `đã dùng $${spent.toFixed(2)} trên $${budget}`;
      const part = spent / budget;
      return part >= from && part < to ? {ok: false, soft: true, now: true, note} : {note};
    })),
    one('turnstile', 'Chống bot (Turnstile)', async () => {
      if (!env.TURNSTILE_SECRET) return missing('khoá Turnstile');
      const body = new FormData();
      body.append('secret', env.TURNSTILE_SECRET);
      body.append('response', 'watchdog');
      // Ma gia luon bi tu choi; dieu can biet la khoa co con dung khong
      const j = (await (await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {method: 'POST', body})).json()) as {'error-codes'?: string[]};
      if (j['error-codes']?.some(c => c.includes('secret'))) return {ok: false, note: 'khoá Turnstile sai, khách không đăng nhập được'};
    }),
  ],

  llm: env => {
    const ask = {system: 'Trả lời đúng một chữ.', user: 'Viết: OK'};
    const why = (p: Promise<unknown>) => p.then(() => '', reason);
    const openai = env.OPENAI_API_KEY ? why(viaOpenAI(env, 'probe', ask)) : null;
    const rh = why(viaRunningHub(env, 'probe', ask));
    // Hong mot duong thi khach van tao duoc bai: canh bao. Hong ca hai moi la loi
    return [
      one('rh-llm', 'AI viết lời dự phòng (RunningHub)', async () => {
        const [bad, oaBad] = await Promise.all([rh, openai ?? 'x']);
        if (bad) return {ok: false, soft: !oaBad, now: bad === EMPTY, note: `${bad}, ${oaBad ? 'OpenAI cũng hỏng, khách không tạo được bài' : 'OpenAI vẫn chạy nhưng đang không có dự phòng'}`};
      }, 45),
      one('openai', 'AI viết lời (OpenAI)', async () => {
        if (!openai) return missing('key OpenAI');
        const [bad, rhBad] = await Promise.all([openai, rh]);
        if (bad) return {ok: false, soft: !rhBad, now: bad === EMPTY, note: rhBad ? bad : `${bad}, bài mới đang tự chuyển sang RunningHub, chậm hơn`};
      }, 45),
    ];
  },

  orders: env => [
    one('failed', 'Đơn tạo bài hỏng', async () => {
      const {results} = await env.DB.prepare("SELECT error FROM orders WHERE stage = 'failed' AND cancelled_at IS NULL AND updated_at > ? AND COALESCE(owner_email, '') != ? LIMIT 200")
        .bind(Date.now() - 60 * MIN, PROBE_OWNER)
        .all<{error: string | null}>();
      const why = new Map<string, number>();
      for (const r of results) {
        const w = reason(r.error ?? '');
        if (w !== 'nội dung bị từ chối') why.set(w, (why.get(w) ?? 0) + 1);
      }
      if (why.size) return {ok: false, now: true, note: `trong 1 giờ qua: ${[...why].map(([w, n]) => `${n} đơn ${w}`).join(', ')}`};
      return {note: 'không có trong 1 giờ qua'};
    }),
    one('sing-failed', 'Video bạn hát quay hỏng', async () => {
      const {results} = await env.DB.prepare(`SELECT json_extract(sing_video, '$.shoot.error') AS error FROM orders WHERE sing_video LIKE '%"failedAt":%' AND json_extract(sing_video, '$.shoot.stage') = 'failed' AND json_extract(sing_video, '$.shoot.failedAt') > ? LIMIT 200`)
        .bind(Date.now() - 60 * MIN)
        .all<{error: string | null}>();
      if (results.length) return {ok: false, now: true, note: `trong 1 giờ qua: ${results.length} video, ${[...new Set(results.map(r => reason(r.error ?? '')))].join(', ')}`};
      return {note: 'không có trong 1 giờ qua'};
    }),
    one('pay-lost', 'Tiền VNPAY chưa ghi nhận', async () => {
      const pay = paymentConfig(env as unknown as Record<string, unknown>);
      if (pay.simulated) return {note: 'thanh toán giả lập'};
      // VNPAY bao thanh cong (khach quay ve co chu ky dung, hoac IPN goi toi nhung bi tu choi) ma don van chua ghi da tra.
      // Khach dong trang truoc khi quay ve va IPN cung khong toi thi khong thay duoc o day: can tra soat voi VNPAY
      const r = await env.DB.prepare(`SELECT COUNT(DISTINCT p.payment_id) AS n FROM vnpay_logs l JOIN payment_attempts p ON p.txn_ref = l.txn_ref
        WHERE l.created_at > ? AND l.created_at < ? AND l.direction = 'in' AND (l.endpoint = 'ipn' OR (l.endpoint = 'return' AND l.http_status = 303))
          AND l.request LIKE '%vnp_ResponseCode=00%' AND l.request LIKE '%vnp_TransactionStatus=00%' AND p.paid_at IS NULL AND p.gateway = ?`)
        .bind(Date.now() - 7 * DAY, Date.now() - IPN_WAIT, pay.gateway)
        .first<{n: number}>();
      if (r?.n) return {ok: false, now: true, note: `${r.n} giao dịch trong 7 ngày qua khách đã trả mà chưa được mở khoá`};
      return {note: 'không có trong 7 ngày qua'};
    }),
    one('stuck', 'Đơn kẹt', async () => {
      const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE stage IN ('lyrics','producer','voice') AND MAX(created_at, COALESCE(rerun_at, 0)) < ? AND COALESCE(owner_email, '') != ?")
        .bind(Date.now() - STUCK, PROBE_OWNER)
        .first<{n: number}>();
      if (r?.n) return {ok: false, now: true, note: `${r.n} đơn chạy quá 30 phút chưa xong`};
      return {note: 'không có'};
    }),
    one('staff', 'Bất thường của nhân viên', async () => {
      // v1 dang nhap gia lap: ai cung vao duoc nen khong bao
      if (mockLogin(env)) return {note: 'bản thử không báo'};
      const {results} = await env.DB.prepare('SELECT detail FROM staff_alerts WHERE seen_at IS NULL AND at > ? ORDER BY at DESC LIMIT 20').bind(Date.now() - 7 * DAY).all<{detail: string}>();
      if (results.length) return {ok: false, soft: true, now: true, note: `${results.length} cảnh báo chưa xem: ${results[0].detail.toLowerCase()}`};
      return {note: 'không có'};
    }),
    one('mail-stuck', 'Email báo bài xong', async () => {
      const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE stage = 'ready' AND email_status IN ('failed','unconfigured') AND created_at > ? AND COALESCE(owner_email, '') != ?")
        .bind(Date.now() - 7 * DAY, PROBE_OWNER)
        .first<{n: number}>();
      if (r?.n) return {ok: false, now: true, note: `${r.n} khách trong 7 ngày qua chưa nhận được, phải gửi lại bằng tay`};
      return {note: 'gửi đủ trong 7 ngày qua'};
    }),
  ],

  modal: env => {
    // Hoi mot viec khong co that: may tra loi gi cung la con song, tru loi token hoac khong tra loi
    const ping = (key: string, label: string, url: string | undefined, path: string) =>
      one(key, label, async () => {
        if (!url || !env.SVC_TOKEN) return missing('địa chỉ hoặc token Modal');
        const r = await fetch(`${url.replace(/\/+$/, '')}${path}`, {headers: {Authorization: `Bearer ${env.SVC_TOKEN}`}});
        await r.body?.cancel();
        if (r.status === 401) return {ok: false, note: 'token Modal sai (401)'};
        if (r.status > 500) return {ok: false, note: `lỗi máy chủ (${r.status})`};
        // Modal tra 404 dang chu khi app da bi go; app con song thi loi cua no la JSON
        if (!r.headers.get('Content-Type')?.includes('json') && r.status !== 500) return {ok: false, note: `không thấy app trên Modal (${r.status})`};
      }, 90);
    return [
      ping('modal-svc', 'Giọng của tôi (Modal)', env.SVC_URL, '/result/watchdog'),
      ...(env.SLIDES_URL ? [ping('modal-slides', 'Video ảnh kỷ niệm (Modal)', env.SLIDES_URL, '/job/watchdog000/out/0')] : []),
      ...(env.LIPSYNC_URL ? [ping('modal-lipsync', 'Video bạn hát (Modal)', env.LIPSYNC_URL, '/job/watchdog000/out/0')] : []),
    ];
  },
};

/** Cau chuyen mau cho bai thu. Email ve chinh hop thu gui di, khong lam phien ai. */
export function probeAnswers(email: string): Answers {
  // Chon lua chon dau tien o moi cau hoi quan he cho toi khi du
  const path: string[] = [];
  for (let i = 0; i < 6 && !walkAddress('me', path).pairs; i++) path.push(walkAddress('me', path).steps.at(-1)!.options[0]);
  return {
    ...EMPTY_ANSWERS,
    ...pickAddress('me', path),
    name: 'Mẹ Lan', occ: 'sinh_nhat', genre: 'ballad', voice: 'female',
    memories: 'Mỗi sáng mẹ dậy sớm nấu xôi cho con đi học. Những chiều mưa mẹ đứng đợi con ở cổng trường với chiếc áo mưa màu xanh.',
    sender: 'Con', email,
  };
}

const BOARD_KEY = 'health/board';
export const loadBoard = (env: Env) => env.BLOBS.get<Board>(BOARD_KEY, 'json');

const SETTINGS_KEY = 'health/settings';
/** Cai dat cua nguoi dang nhap gia lap: Health.plan khong bao gio doc khoa nay. */
const DEMO_KEY = 'health/settings-demo';
const TEST_KEY = 'health/test';
/** Cai dat bot. Chua luu, hoac ban luu cu thieu truong moi, thi dien gia tri mac dinh. */
export async function loadBot(env: Env, demo = false): Promise<BotView> {
  const r = await env.BLOBS.get<BotView>(demo ? DEMO_KEY : SETTINGS_KEY, 'json');
  const tag = demo ? {demo} : {};
  if (!r) return {settings: DEFAULT_SETTINGS, saved: null, ...tag};
  const s = parseSettings({...DEFAULT_SETTINGS, ...r.settings, send: {...DEFAULT_SETTINGS.send, ...r.settings?.send}, loud: {...DEFAULT_SETTINGS.loud, ...r.settings?.loud}});
  return {settings: typeof s === 'string' ? DEFAULT_SETTINGS : s, saved: r.saved, ...tag};
}
export const saveBot = (env: Env, v: BotView) => env.BLOBS.put(v.demo ? DEMO_KEY : SETTINGS_KEY, JSON.stringify(v));
export const lastBotTest = (env: Env) => env.BLOBS.get<NonNullable<WatchPlan['test']>>(TEST_KEY, 'json');
export const askBotTest = (env: Env, by: string) => env.BLOBS.put(TEST_KEY, JSON.stringify({at: Date.now(), by}));

export class Health extends WorkerEntrypoint<Env> implements HealthApi {
  async version(): Promise<VersionInfo> {
    const v = this.env.CF_VERSION;
    return {id: v?.id ?? '', tag: v?.tag ?? '', at: v?.timestamp ?? ''};
  }

  async release(): Promise<Release | null> {
    return this.env.BLOBS.get<Release>('release/notes', 'json');
  }

  async compare(): Promise<Compare | null> {
    return loadCompare(this.env.BLOBS, (this.env.APP_BASE_URL ?? '').replace(/\/+$/, ''));
  }

  async check(groups: HealthGroup[]): Promise<HealthCheck[]> {
    return Promise.all(groups.flatMap(g => GROUPS[g]?.(this.env) ?? []));
  }

  async trouble(): Promise<TroubleOrder[]> {
    const now = Date.now();
    const {results} = await this.env.DB.prepare(
      `SELECT id, stage, error, email_error, created_at, updated_at, replaced_by FROM orders
       WHERE COALESCE(owner_email, '') != ?1 AND (
         (stage = 'failed' AND cancelled_at IS NULL AND updated_at > ?2)
         OR (stage IN ('lyrics','producer','voice') AND MAX(created_at, COALESCE(rerun_at, 0)) < ?3)
         OR (stage = 'ready' AND email_status IN ('failed','unconfigured') AND created_at > ?4))
       ORDER BY updated_at DESC LIMIT 50`,
    )
      .bind(PROBE_OWNER, now - DAY, now - STUCK, now - 7 * DAY)
      .all<{id: string; stage: string; error: string | null; email_error: string | null; created_at: number; updated_at: number; replaced_by: string | null}>();
    return results.map((r): TroubleOrder =>
      r.stage === 'failed' ? {id: r.id, kind: 'failed', why: reason(r.error ?? ''), at: r.updated_at, redone: !!r.replaced_by}
      : r.stage === 'ready' ? {id: r.id, kind: 'mail', why: reason(r.email_error ?? ''), at: r.created_at}
      : {id: r.id, kind: 'stuck', why: r.stage === 'lyrics' ? 'viết lời' : r.stage === 'voice' ? 'đổi giọng' : 'tạo nhạc', at: r.created_at});
  }

  async plan(): Promise<WatchPlan> {
    const [{settings}, test, short] = await Promise.all([loadBot(this.env), lastBotTest(this.env), lastShort(this.env)]);
    return {settings, test, short: short?.at ?? 0};
  }

  async day(ago: number): Promise<DayStats> {
    const vn = 7 * 60 * MIN;
    const from = (Math.floor((Date.now() + vn) / DAY) - ago) * DAY - vn;
    const to = from + DAY;
    const [o, p] = await Promise.all([
      this.env.DB.prepare(
        `SELECT COUNT(*) AS made, COALESCE(SUM(ready_at IS NOT NULL), 0) AS ready, COALESCE(SUM(stage = 'failed'), 0) AS failed,
           COALESCE(SUM(stage IN ('lyrics','producer','voice')), 0) AS running, AVG(ready_at - created_at) AS avgMs, COALESCE(SUM(cost_usd), 0) AS usd
         FROM orders WHERE created_at >= ? AND created_at < ? AND COALESCE(owner_email, '') != ?`,
      ).bind(from, to, PROBE_OWNER).first<Omit<DayStats, 'paid' | 'vnd' | 'simulated'>>(),
      this.env.DB.prepare('SELECT COUNT(DISTINCT order_id) AS paid, COALESCE(SUM(amount_vnd), 0) AS vnd FROM payment_attempts WHERE paid_at >= ? AND paid_at < ?').bind(from, to).first<{paid: number; vnd: number}>(),
    ]);
    return {...o!, ...p!, simulated: paymentConfig(this.env as unknown as Record<string, unknown>).simulated};
  }

  async openaiSpend(): Promise<OpenAiSpend> {
    const {results} = await this.env.DB.prepare("SELECT key_tag AS k, SUM(usd) AS total, COALESCE(SUM(CASE WHEN day > ? THEN usd END), 0) AS week FROM api_spend WHERE provider = 'openai' GROUP BY key_tag")
      .bind(vnDay(Date.now() - 7 * DAY)).all<{k: string; total: number; week: number}>();
    return Object.fromEntries(results.map(r => [r.k, {total: r.total, week: r.week}]));
  }

  async report(board: Board) {
    await this.env.BLOBS.put(BOARD_KEY, JSON.stringify(board));
  }

  async shareCode() {
    const r = await this.env.DB.prepare(
      `SELECT o.share_code AS code FROM orders o LEFT JOIN users u ON u.email = o.owner_email
       WHERE o.share_code IS NOT NULL AND o.unlocked_at IS NOT NULL AND o.stage = 'ready' AND o.removed_at IS NULL AND u.delete_at IS NULL ORDER BY o.created_at DESC LIMIT 1`,
    ).first<{code: string}>();
    return r?.code ?? null;
  }

  async probeStart() {
    await this.probeEnd();
    const a = probeAnswers(this.env.SMTP_GMAIL_USER?.trim() || PROBE_OWNER);
    const bad = validateAnswers(a);
    if (bad) throw new Error(`Bài thử không hợp lệ: ${bad}`);
    return (await createOrder(this.env, a, PROBE_OWNER)).id;
  }

  /** Cron cua worker nay tu day don di tiep; o day chi doc. */
  async probeState(id: string): Promise<ProbeState> {
    const row = await getRow(this.env, id);
    if (!row || row.owner_email !== PROBE_OWNER) return {state: 'failed', step: 'Tạo đơn', note: 'không thấy đơn thử', ms: 0};
    const ms = (row.ready_at ?? row.updated_at) - row.created_at;
    const step = row.lyrics ? 'Tạo nhạc' : 'Viết lời';
    if (row.stage === 'failed') return {state: 'failed', step, note: reason(row.error ?? ''), ms};
    if (row.stage !== 'ready') return {state: 'running', step, ms: Date.now() - row.created_at};
    const song = await this.env.BLOBS.get(`audio/${id}/0`, 'arrayBuffer');
    if (!song || song.byteLength < 200_000) return {state: 'failed', step: 'Lưu bài hát', note: 'file nhạc thiếu hoặc quá ngắn', ms};
    if (row.email_status === 'sent') return {state: 'ok', step: 'Xong', ms};
    if (row.email_status === 'failed' || row.email_status === 'unconfigured') return {state: 'failed', step: 'Gửi email', note: reason(row.email_error ?? ''), ms};
    return {state: 'running', step: 'Gửi email', ms: Date.now() - row.created_at};
  }

  /** Xoa moi bai thu con lai. Chi dung toi don cua PROBE_OWNER. */
  async probeEnd() {
    const {results} = await this.env.DB.prepare('SELECT id FROM orders WHERE owner_email = ?').bind(PROBE_OWNER).all<{id: string}>();
    for (const {id} of results) {
      for (const p of ORDER_PREFIXES) await deletePrefix(this.env, `${p}/${id}/`);
      await this.env.DB.prepare('DELETE FROM orders WHERE id = ? AND owner_email = ?').bind(id, PROBE_OWNER).run();
    }
  }
}
