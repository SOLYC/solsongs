// Watchdog: moi phut thuc day, kiem tra nhung gi toi han, chi nhan vao nhom khi co chuyen.
import {DurableObject} from 'cloudflare:workers';
import {readBoard, type Board, type BoardEvent, type BoardItem, type HealthApi, type HealthCheck, type HealthGroup, type ReleaseItem, type TroubleOrder} from '../shared/health';
import {DEFAULT_SETTINGS, inQuiet, type MsgKind, vnHour, type WatchPlan, type WatchSettings} from '../shared/watchSettings';
import {type Fault, type Link, LLM, needsOrders, type Orders, redAlert, todos} from './alert';
import {readUsd, type Seen, totals, type Wallet, WALLET_SITE, walletCheck, walletNote} from './openaiWallet';
import {COMMANDS, hookSecret, tg} from './telegram';
import {changes} from './release';
import {PAUSED, webChecks} from './web';

type Env = {WATCH: DurableObjectNamespace<Watch>; TELEGRAM_BOT_TOKEN?: string; TELEGRAM_CHAT_ID?: string; V1: HealthApi; LIVE: HealthApi};
type Target = {name: string; origin: string; api: (env: Env) => HealthApi};

/** Cac ban dang theo doi, ban chinh dung truoc trong cau tra loi. Khoa la ten dung trong `npm run key` va ten Durable Object: khong doi. */
const TARGETS: Record<string, Target> = {
  live: {name: 'solsong.ai', origin: 'https://solsong.ai', api: env => env.LIVE},
  v1: {name: 'v1.solsong.ai', origin: 'https://v1.solsong.ai', api: env => env.V1},
};

/** Ten ban trong lenh doi key. */
const siteId = (t: Target) => Object.keys(TARGETS).find(k => TARGETS[k] === t)!;

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

type Job = 'web' | HealthGroup;
/** Modal thua: moi lan goi la danh thuc may, tinh tien toi khi may ngu lai (~5 phut). */
const EVERY: Record<Job, number> = {web: 5 * MIN, data: 5 * MIN, keys: 30 * MIN, llm: 30 * MIN, orders: 30 * MIN, modal: 6 * HOUR};
const JOBS = Object.keys(EVERY) as Job[];
/** Loi lan dau: thu lai som de xac nhan. */
const RETRY = 2 * MIN;
const PROBE_MAX = 30 * MIN;

/** Cac nhom tren trang Tinh trang he thong. */
const GROUPS: {name: string; every: string; jobs: (Job | 'probe')[]}[] = [
  {name: 'Trang web, thử như khách', every: '5 phút một lần', jobs: ['web', 'data']},
  {name: 'Dịch vụ và key', every: '30 phút một lần', jobs: ['keys', 'llm']},
  {name: 'Đơn hàng', every: '30 phút một lần', jobs: ['orders']},
  {name: 'Máy trên Modal', every: '6 giờ một lần', jobs: ['modal']},
  {name: 'Tạo thử một bài hát', every: '', jobs: ['probe']},
];
const PROBE_LABEL = 'Tạo thử một bài hát';

type Bad = {job: Job | 'probe'; label: string; note: string; soft: boolean; fails: number; since: number; told: number | null; /** Tin nhan gan nhat noi ve loi nay. */ msg?: number; /** Nguoi nhan xu ly: thoi nhac lai. */ by?: string; /** Bao trong gio yen: het gio yen thi keu lai. */ hush?: boolean};
/** loud: co chuong. keys: loi trong tin, de gan nut nhan viec. bold: cac dong in dam. links: nut mo trang. */
type Msg = {text: string; loud?: boolean; keys?: string[]; bold?: string[]; links?: Link[]};
type State = {
  version: string | null;
  tag: string;
  /** Ban moi thay lan dau; phut sau van thay moi tinh (luc dang deploy hai ban chay xen ke). */
  pending: string | null;
  due: Partial<Record<Job, number>>;
  bad: Record<string, Bad>;
  probe: {due: number; id: string | null; startedAt: number};
  /** Tin chua gui duoc. */
  outbox: Msg[];
  /** Ket qua gan nhat cua tung nhom, va dien bien 30 ngay, cho trang /admin. */
  last: Partial<Record<Job | 'probe', {at: number; checks: HealthCheck[]}>>;
  events: BoardEvent[];
  /** Nhom da doi ma (nhom thuong len nhom lon). */
  chat?: number;
  /** Chu de rieng cua ban nay trong nhom; 0 = nhom khong chia chu de. */
  thread?: number;
  /** Co nguoi vua goi /kiemtra. */
  asked?: boolean;
  forcedAt?: number;
  /** Bang lenh da dang ky voi Telegram, de tu cap nhat khi them lenh. */
  menu?: string;
  /** Cai dat lay tu /admin; web sap thi dung ban nay. */
  cfg?: WatchSettings;
  /** Lan gan nhat web bao thieu tien ma da xem vi. */
  shortAt?: number;
  testAt?: number;
  /** Tin dinh ky da gui: "2026-12-24@14", co * la ban tin ngay. */
  report?: string;
  /** Thay doi cua ban dang chay, cho lenh /banmoi. */
  news?: {sha: string; text: string};
  bot?: {ok: boolean; group: string; name: string; link?: string; at: number};
  /** So du OpenAI nguoi trong nhom nhap; chi Watch cua WALLET_SITE giu. */
  wallet?: Wallet;
  spent?: Seen;
};

const VN = 7 * HOUR;
const nextProbe = (now: number, hour: number) => {
  const at = Math.floor((now + VN) / DAY) * DAY - VN + hour * HOUR;
  return at > now ? at : at + DAY;
};
const cfgOf = (s: State) => s.cfg ?? DEFAULT_SETTINGS;
const line = (label: string, note?: string) => (note ? `${label}: ${note}` : label);
const span = (ms: number) => (ms < HOUR ? `${Math.max(1, Math.round(ms / MIN))} phút` : ms < DAY ? `${Math.round(ms / HOUR)} giờ` : `${Math.round(ms / DAY)} ngày`);
const took = (ms: number) => `${Math.floor(ms / MIN)} phút ${Math.round((ms % MIN) / 1000)} giây`;

const addEvent = (s: State, e: BoardEvent) => {
  s.events = [e, ...s.events.filter(x => x.at > e.at - 30 * DAY)].slice(0, 200);
};
const badEvent = (b: Bad, at: number): BoardEvent => ({at, tone: b.soft ? 'warn' : 'bad', title: `${b.soft ? 'Để ý' : 'Lỗi'}: ${b.label}`, note: b.note});
const fixedEvent = (b: Bad, at: number): BoardEvent => ({at, tone: 'ok', title: `Đã ổn: ${b.label}`, note: `sau ${span(at - b.since)}`});

/** Xep tin vao hang cho, theo cai dat: loai nao gui, loai nao co chuong, gio yen. */
function push(s: State, now: number, kind: MsgKind | 'plain' | 'test', text: string, keys: string[] = [], more: Pick<Msg, 'bold' | 'links'> = {}) {
  const c = cfgOf(s);
  const listed = kind !== 'plain' && kind !== 'test';
  if (listed && !c.send[kind]) return;
  const loud = kind === 'test' || (listed && c.loud[kind]);
  const quiet = loud && inQuiet(c, now);
  if (quiet && kind === 'bad') for (const k of keys) if (!s.bad[k].soft) s.bad[k].hush = true;
  s.outbox.push({text, keys, loud: loud && !quiet, ...more});
}

const faults = (s: State, keys: string[]): Fault[] => keys.map(key => ({key, label: s.bad[key].label, note: s.bad[key].note, soft: s.bad[key].soft, since: s.bad[key].since}));
const boardLink = (t: Target): Link => ({text: 'Mở trang tình trạng', url: `${t.origin}/admin#system`});
/** Muc cua khach vua kiem tra va dang dat, de noi ro phan nao khong bi anh huong. */
const FINE: Record<string, string> = {login: 'đăng nhập', listen: 'nghe bài', pay: 'thanh toán'};
const fine = (s: State) => (s.bad.home || s.bad.db ? [] : (s.last.web?.checks ?? []).filter(c => c.ok && FINE[c.key] && !(c.key === 'pay' && c.note?.startsWith(PAUSED)) && !(c.key === 'login' && (s.bad.gmail || s.bad.turnstile)) && !(c.key === 'pay' && (s.bad.vnpay || s.bad['pay-lost'])) && !c.note?.startsWith('chưa')).map(c => FINE[c.key]));
/** Vi tri cac dong in dam trong tin, theo cach Telegram dem ky tu. */
function boldAt(text: string, lines: string[] = []) {
  let offset = 0;
  return text.split('\n').flatMap(l => {
    const e = lines.includes(l) ? [{type: 'bold', offset, length: l.length}] : [];
    offset += l.length + 1;
    return e;
  });
}

function board(s: State, now: number): Board {
  const c = cfgOf(s);
  const item = (at: number, c: HealthCheck): BoardItem => {
    const b = s.bad[c.key];
    if (c.ok || !b) return {key: c.key, label: c.label, state: 'ok', note: c.note, at};
    return {key: c.key, label: c.label, state: b.told ? (b.soft ? 'warn' : 'bad') : 'retry', note: c.note, at, since: b.since, by: b.by};
  };
  return {
    at: now,
    groups: GROUPS.map(({name, every, jobs}) => ({
      name, every: every || (c.probe ? `${c.probeAt}:00 mỗi ngày` : 'đang tắt'),
      items: jobs.flatMap((j): BoardItem[] => {
        const l = s.last[j];
        if (j === 'probe' && !c.probe) return [{key: 'probe', label: PROBE_LABEL, state: 'wait', note: 'đã tắt trong cài đặt bot', at: null}];
        return l ? l.checks.map(c => item(l.at, c)) : j === 'probe' ? [{key: 'probe', label: PROBE_LABEL, state: 'wait', note: 'chưa chạy lần nào', at: null}] : [];
      }),
    })),
    events: s.events,
    ...(s.bot ? {bot: {ok: s.bot.ok, group: s.bot.group, name: s.bot.name, link: s.bot.link}} : {}),
  };
}

const clock = (t: number) => new Intl.DateTimeFormat('vi-VN', {timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', hourCycle: 'h23'}).format(t);
const KIND: Record<TroubleOrder['kind'], string> = {failed: '🔴 Hỏng', stuck: '🟡 Kẹt', mail: '✉️ Chưa gửi được email'};
const TROUBLE_MAX = 10;

/** Cac lenh hoi thang worker web. */
const ASK: Record<string, (t: Target, api: HealthApi, s: State) => Promise<string | null>> = {
  async donloi(t, api) {
    const all = await api.trouble();
    if (!all.length) return `🟢 ${t.name}: không có đơn hỏng, đơn kẹt hay email chưa gửi.`;
    return [`${t.name}: ${all.length >= 50 ? 'từ 50' : all.length} đơn cần xem`,
      ...all.slice(0, TROUBLE_MAX).map(o => `${KIND[o.kind]} · ${o.why} · ${clock(o.at)}${o.redone ? ' · khách đã tạo lại' : ''}\n${t.origin}/admin#orders/${o.id}`),
      ...(all.length > TROUBLE_MAX ? [`… và các đơn cũ hơn, xem trong ${t.origin}/admin#orders`] : [])].join('\n\n');
  },
  async homnay(t, api) {
    const d = await api.day(0);
    return [`📊 ${t.name} hôm nay`,
      `Bài tạo: ${d.made} (xong ${d.ready}, hỏng ${d.failed}, đang chạy ${d.running})`,
      `Thời gian làm trung bình: ${d.avgMs == null ? 'chưa có bài xong' : took(d.avgMs)}`,
      `Đơn trả tiền: ${d.paid} · ${d.vnd.toLocaleString('vi-VN')}₫${d.simulated ? ' (thanh toán giả lập)' : ''}`,
      `Tiền RunningHub làm bài: $${d.usd.toFixed(2)}`].join('\n');
  },
  async khacnhau(t, api) {
    // Bang chi co mot, nam tren v1
    if (t !== TARGETS.v1) return null;
    const [c, r] = await Promise.all([api.compare(), api.release().catch(() => null)]);
    if (!c) return 'Chưa có bảng so sánh v1 với bản chính.';
    // Bang sua bang tay: noi ro nhung gi len sau khi sua bang
    const at = r && c.sha ? r.items.findIndex(i => i.sha === c.sha) : -1;
    const names = (l: ReleaseItem[]) => [...l.slice(0, 8).map(i => `• ${i.title}`), ...(l.length > 8 ? [`… và ${l.length - 8} thay đổi khác`] : [])];
    const late = at > 0 ? ['⚠️ Lên v1 sau khi sửa bảng, bảng có thể chưa ghi:', ...names(r!.items.slice(0, at))]
      : at < 0 ? ['⚠️ Không rõ bảng khớp với bản nào đang chạy, có thể thiếu thay đổi mới.'] : [];
    const main = r?.mainOnly?.length ? ['⚠️ Bản chính có mà v1 chưa nhận:', ...names(r.mainOnly)] : [];
    const none = (x: string) => (x.startsWith('✕') ? 'không có' : x);
    return [`🔀 v1 khác bản chính ở ${c.groups.reduce((n, g) => n + g.rows.length, 0)} mục${c.updated ? ` (bảng cập nhật ${c.updated})` : ''}`,
      ...[late, main].filter(l => l.length).map(l => l.join('\n')),
      ...c.groups.flatMap(g => [...(g.name ? [`— ${g.name} —`] : []), ...g.rows.map(r => `▪️ ${r.name}\nBản chính: ${none(r.main)}\nv1: ${none(r.v1)}`)]),
      `Xem cả bảng: ${c.url}`].join('\n\n');
  },
  async banmoi(t, api, s) {
    const v = await api.version();
    const tag = v.tag || s.tag;
    return [`🚀 ${t.name} đang chạy: ${tag || 'bản không ghi tên'}`, `${v.tag || !s.tag ? 'Lên lúc' : 'Đổi key hoặc cấu hình lần cuối lúc'} ${v.at ? clock(Date.parse(v.at)) : 'không rõ'}`,
      ...(s.news && tag.startsWith(s.news.sha) ? ['', s.news.text] : [])].join('\n');
  },
};

const MARK = {bad: '🔴', warn: '🟡', retry: '⚪', wait: '⚪', ok: '🟢'};
/** Tra loi /tinhtrang va /kiemtra. */
function summary(t: Target, b: Board, now: number): string {
  const {lost, bad, warn} = readBoard(b, now);
  const items = b.groups.flatMap(g => g.items);
  if (!items.some(i => i.at)) return `${t.name}: chưa kiểm tra lần nào.`;
  const off = [...bad, ...warn, ...items.filter(i => i.state === 'retry')];
  const head = lost ? `⚪ ${t.name}: không có kết quả mới từ ${span(now - b.at)} trước` : off.length ? `${MARK[off[0].state]} ${t.name}: ${bad.length} lỗi, ${warn.length} cần để ý` : `🟢 ${t.name}: mọi thứ đang chạy`;
  return [head, ...off.map(i => `${MARK[i.state]} ${line(i.label, i.note)}${i.state === 'retry' ? ' (đang thử lại)' : ''}${i.by ? ` · ${i.by} đang xử lý` : ''}`)].join('\n');
}

export class Watch extends DurableObject<Env> {
  #busy = false;
  /** Mot ban trang thai duy nhat trong bo nho: lenh tu nhom va luot kiem tra cung sua tren do. */
  #s!: State;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      this.#s = {version: null, tag: '', pending: null, due: {}, bad: {}, probe: {due: nextProbe(Date.now(), DEFAULT_SETTINGS.probeAt), id: null, startedAt: 0}, outbox: [], last: {}, events: [], ...(await ctx.storage.get<State>('s'))};
    });
  }

  #save = () => this.ctx.storage.put('s', this.#s);
  #mine = (chat: number) => String(chat) === String(this.#s.chat ?? this.env.TELEGRAM_CHAT_ID);

  /** Lenh go trong nhom. null: khong phai nhom cua minh, im lang. */
  async command(id: string, chat: number, cmd: string, arg = '', name = 'Ai đó'): Promise<string | null> {
    if (!this.#mine(chat)) return null;
    const t = TARGETS[id];
    const s = this.#s;
    const now = Date.now();
    if (cmd === 'tinhtrang') return summary(t, board(s, Math.max(0, ...Object.values(s.last).map(l => l.at))), now);
    if (cmd === 'sodu') {
      const l = s.last.keys;
      const w = l?.checks.find(c => c.key === 'wallet');
      const rh = w ? `${t.name}: ví RunningHub ${w.note ?? 'không rõ'} (${span(now - l!.at)} trước)` : `${t.name}: chưa đọc được số dư.`;
      if (id !== WALLET_SITE) return rh;
      await this.#spent(s);
      return `Ví OpenAI, chung cho mọi bản: ${s.wallet ? `${walletNote(s.wallet, s.spent ?? {})} (ước tính từ số nhập ${clock(s.wallet.at)})` : 'chưa nhập số dư, gõ ví dụ /openai 12.5'}\n\n${rh}`;
    }
    if (cmd === 'openai' || cmd === 'napopenai') return id === WALLET_SITE ? this.#setWallet(s, cmd === 'napopenai', arg, name, now) : null;
    if (cmd === 'kiemtra') {
      if (now - (s.forcedAt ?? 0) < 2 * MIN) return `${t.name}: vừa kiểm tra xong, chờ khoảng 2 phút rồi gọi lại.`;
      s.forcedAt = now;
      s.asked = true;
      s.due = {};
      if (s.bot) s.bot.at = 0;
      await this.#save();
      return `${t.name}: đang kiểm tra toàn bộ, khoảng 1–2 phút có kết quả.`;
    }
    if (Object.hasOwn(ASK, cmd)) {
      return ASK[cmd](t, t.api(this.env), s).catch(() => `${t.name}: chưa đọc được, web không trả lời. Gõ /tinhtrang để xem.`);
    }
    return null;
  }

  /** Doc so chi tieu OpenAI cua moi ban. Tra ten cac ban khong doc duoc. */
  async #spent(s: State): Promise<string[]> {
    const miss: string[] = [];
    await Promise.all(Object.entries(TARGETS).map(async ([id, t]) => {
      const x = await t.api(this.env).openaiSpend().catch(() => null);
      if (x) s.spent = {...s.spent, [id]: x};
      else miss.push(t.name);
    }));
    return miss;
  }

  /** /openai 12.5: so du dang thay. /napopenai 50: vua nap them. */
  async #setWallet(s: State, add: boolean, arg: string, name: string, now: number): Promise<string> {
    const usd = readUsd(arg);
    if (usd === null || (add && !usd)) return add ? 'Gõ kèm số đô la vừa nạp, ví dụ /napopenai 50' : 'Gõ kèm số dư đang thấy trên trang Billing của OpenAI, ví dụ /openai 12.5';
    if (add && !s.wallet) return 'Chưa có số dư để cộng thêm. Xem số dư trên trang Billing của OpenAI rồi gõ, ví dụ /openai 62.5';
    const miss = await this.#spent(s);
    // Thieu so cua mot ban thi moc sai: lan doc sau se tru ca chi tieu cu
    if (!add && miss.length) return `Chưa ghi: không đọc được sổ chi tiêu của ${miss.join(', ')}. Thử lại sau ít phút.`;
    s.wallet = add ? {...s.wallet!, usd: s.wallet!.usd + usd} : {usd, base: totals(s.spent ?? {}), at: now, by: name};
    s.due.keys = 0;
    addEvent(s, {at: now, tone: 'info', title: add ? `${name} nạp OpenAI $${usd}` : `${name} nhập số dư OpenAI $${usd}`});
    await this.#save();
    return `Đã ghi. Ví OpenAI ${walletNote(s.wallet, s.spent ?? {})}.`;
  }

  /** Nhom thuong len nhom lon (vd vua cho bot lam admin): doi sang ma moi, link cu bo. */
  async moved(chat: number, to: number) {
    if (this.#mine(chat)) {
      this.#move(this.#s, to);
      await this.#save();
    }
  }
  #move(s: State, to: number) {
    s.chat = to;
    s.thread = undefined;
    if (s.bot) s.bot = {...s.bot, link: undefined, at: 0};
  }

  /** Bam nut nhan viec duoi mot tin bao loi. */
  async take(chat: number, msg: number, name: string): Promise<{toast: string; by?: string} | null> {
    if (!this.#mine(chat)) return null;
    const s = this.#s;
    const list = Object.values(s.bad).filter(b => b.msg === msg);
    if (!list.length) return {toast: 'Lỗi này đã hết hoặc đã có tin mới hơn.'};
    const taken = list.find(b => b.by)?.by;
    if (taken) return {toast: `${taken} đang xử lý rồi.`, by: taken};
    for (const b of list) b.by = name;
    addEvent(s, {at: Date.now(), tone: 'info', title: `${name} nhận xử lý`, note: list.map(b => b.label).join(', ')});
    await this.#save();
    return {toast: 'Đã ghi nhận, sẽ không nhắc lại nữa.', by: name};
  }

  async tick(id: string, now = Date.now()): Promise<void> {
    // Lan truoc con dang cho may cham: bo qua phut nay
    if (this.#busy) return;
    this.#busy = true;
    try {
      const s = this.#s;
      const before = JSON.stringify(s);
      const seen = () => JSON.stringify([s.last, s.events, s.bot?.ok, s.bot?.group, s.bot?.link, cfgOf(s).probe, cfgOf(s).probeAt]);
      const shown = seen();
      const asked = s.asked;
      await this.#run(TARGETS[id], s, now);
      if (asked) {
        s.asked = false;
        push(s, now, 'plain', summary(TARGETS[id], board(s, now), now));
      }
      await this.#report(TARGETS[id], s, now);
      await this.#who(s, now);
      await this.#flush(TARGETS[id], s);
      // Web dang sap thi bo qua: lan gui sau mang du ca phan nay
      if (seen() !== shown) await TARGETS[id].api(this.env).report(board(s, now)).catch(() => console.error('khong gui duoc bang tinh trang'));
      const menu = JSON.stringify(COMMANDS);
      if (this.env.TELEGRAM_BOT_TOKEN && this.env.TELEGRAM_CHAT_ID && s.menu !== menu && (await tg(this.env.TELEGRAM_BOT_TOKEN, 'setMyCommands', {commands: COMMANDS, scope: {type: 'chat', chat_id: this.#chat(s)}})).ok) s.menu = menu;
      if (JSON.stringify(s) !== before) await this.#save();
    } finally {
      this.#busy = false;
    }
  }

  /** Cai dat vua doi trong /admin. */
  #apply(s: State, plan: WatchPlan, now: number) {
    const old = cfgOf(s);
    const c = (s.cfg = plan.settings);
    if (c.probe !== old.probe || c.probeAt !== old.probeAt) {
      s.probe.due = nextProbe(now, c.probeAt);
      if (!c.probe) delete s.bad.probe;
    }
    if (c.walletLow !== old.walletLow || c.walletEmpty !== old.walletEmpty) s.due.keys = 0;
    // Web vua dung mot video vi vi thieu tien: xem vi va don hong ngay, khong doi du 30 phut
    if ((plan.short ?? 0) > (s.shortAt ?? 0)) {
      s.shortAt = plan.short;
      s.due.keys = s.due.orders = 0;
    }
    if (plan.test && plan.test.at > (s.testAt ?? 0)) {
      s.testAt = plan.test.at;
      push(s, now, 'test', `🔔 Tin thử từ trang quản trị (${plan.test.by}). Bot vẫn gửi được vào nhóm này.`);
    }
  }

  /** Tin tinh trang dinh ky va ban tin tong ket ngay: gui ca khi khong co loi, khong chuong. Trung gio thi chi gui ban tin ngay. */
  async #report(t: Target, s: State, now: number) {
    const c = cfgOf(s);
    const hour = vnHour(now);
    const day = c.daily && hour === c.dailyAt;
    if (!day && !(c.pulse && hour % c.pulse === 0)) return;
    const date = new Date(now + VN).toISOString().slice(0, 10);
    const slot = `${date}@${hour}${day ? '*' : ''}`;
    if (s.report === slot) return;
    const b = board(s, now);
    const items = b.groups.flatMap(g => g.items).filter(i => i.at);
    if (!items.length) return;
    s.report = slot;
    const api = t.api(this.env);
    const [d, orders] = await Promise.all([api.day(day ? 1 : 0).catch(() => null), api.trouble().catch(() => null)]);
    const off = items.filter(i => i.state === 'bad' || i.state === 'warn');
    const wallet = items.find(i => i.key === 'wallet')?.note;
    const oa = s.wallet && items.find(i => i.key === 'openai-wallet')?.note;
    const score = `${items.filter(i => i.state === 'ok').length}/${items.length} mục đạt`;
    const when = day ? 'Hôm qua' : 'Hôm nay';
    push(s, now, 'plain', [
      ...(day ? [`☀️ ${t.name}, bản tin ${date.slice(8)}/${date.slice(5, 7)}`, `Tình trạng: ${score}`] : [`${MARK[off.some(i => i.state === 'bad') ? 'bad' : off.length ? 'warn' : 'ok']} ${t.name} lúc ${hour}:00 · ${score}`]),
      ...off.map(i => `${MARK[i.state]} ${line(i.label, i.note)}${i.by ? ` · ${i.by} đang xử lý` : ''}`),
      ...(d ? [`${when}: ${d.made} bài (xong ${d.ready}, hỏng ${d.failed})${d.avgMs == null ? '' : `, trung bình ${took(d.avgMs)}`}`,
        `Đơn trả tiền: ${d.paid} · ${d.vnd.toLocaleString('vi-VN')}₫${d.simulated ? ' (thanh toán giả lập)' : ''}`] : [`${when}: chưa đọc được số liệu`]),
      ...(wallet && !off.some(i => i.key === 'wallet') ? [`Ví RunningHub: ${wallet}`] : []),
      ...(oa && !off.some(i => i.key === 'openai-wallet') ? [`Ví OpenAI: ${oa}`] : []),
      ...(orders?.length ? [`Đơn cần xem: ${orders.length >= 50 ? 'từ 50' : orders.length}, gõ /donloi`] : orders && day ? ['Đơn cần xem: không có'] : []),
    ].join('\n'));
  }

  /** Ten nhom, ten bot, link vao nhom, de hien trong /admin. */
  async #who(s: State, now: number) {
    const token = this.env.TELEGRAM_BOT_TOKEN;
    if (!token || !this.env.TELEGRAM_CHAT_ID) return void (s.bot = undefined);
    if (s.bot && now - s.bot.at < (s.bot.ok && s.bot.link ? DAY : 10 * MIN)) return;
    const [me, chat] = await Promise.all([tg(token, 'getMe', {}), tg(token, 'getChat', {chat_id: this.#chat(s)})]);
    let link = chat.result?.username ? `https://t.me/${chat.result.username}` : s.bot?.link;
    // Nguoi bam link phai duoc admin nhom duyet: trang quan tri v1 ai cung mo duoc
    if (!link && chat.ok) link = (await tg(token, 'createChatInviteLink', {chat_id: this.#chat(s), name: 'Trang quản trị Solsong', creates_join_request: true})).result?.invite_link;
    s.bot = {link, ok: me.ok && chat.ok, group: chat.result?.title ?? s.bot?.group ?? '', name: me.result?.username ?? s.bot?.name ?? '', at: now};
  }

  async #run(t: Target, s: State, now: number) {
    const api = t.api(this.env);
    const plan = await api.plan().catch(() => null);
    if (plan) this.#apply(s, plan, now);
    let v: {id: string; tag: string} | null = null;
    try {
      v = await api.version();
    } catch {
      // Worker chua co Health hoac da sap: cac nhom kiem tra ben duoi se bao
    }
    if (v?.id && v.id !== s.version) {
      if (s.pending === v.id) return this.#newVersion(t, s, v, now);
      s.pending = v.id;
    } else if (v?.id) s.pending = null;

    const jobs = JOBS.filter(j => (s.due[j] ?? 0) <= now);
    const news: Bad[] = [];
    const fixed: Bad[] = [];
    for (const [job, checks] of await this.#checks(t, api, jobs)) this.#note(s, job, checks, now, news, fixed);
    await this.#probe(t, api, s, now, news, fixed);

    // Het gio yen: loi bao luc yen ma chua ai nhan thi keu lai
    if (!inQuiet(cfgOf(s), now)) for (const b of Object.values(s.bad)) {
      if (b.hush && !b.by && !b.soft && !news.includes(b)) {
        b.told = now;
        news.push(b);
      }
      b.hush = undefined;
    }

    // Mot duong AI viet loi vua bao hong nang thi duong kia cung dang hong: gop vao mot tin
    if (news.some(b => !b.soft && LLM.some(k => s.bad[k] === b))) for (const k of LLM) {
      const b = s.bad[k];
      if (!b || b.soft || b.told) continue;
      b.told = now;
      addEvent(s, badEvent(b, now));
      news.push(b);
    }

    const hard = news.filter(b => !b.soft);
    const soft = news.filter(b => b.soft);
    const keys = (l: Bad[]) => Object.keys(s.bad).filter(k => l.includes(s.bad[k]));
    if (hard.length) {
      const l = faults(s, keys(hard));
      const {text, bold, links} = redAlert({...t, id: siteId(t)}, l, fine(s), needsOrders(l) ? await this.#orders(api) : null, now, span);
      push(s, now, 'bad', text, keys(hard), {bold, links: [...links, boardLink(t)]});
    }
    if (soft.length) {
      const title = `🟡 ${t.name} cần để ý`;
      const todo = todos(faults(s, keys(soft)), {...t, id: siteId(t)});
      push(s, now, 'warn', [title, ...soft.map(b => `• ${line(b.label, b.note)}`), ...(todo.lines.length ? ['', 'Nên làm', ...todo.lines] : [])].join('\n'), keys(soft), {bold: [title, 'Nên làm'], links: [...todo.links, boardLink(t)]});
    }
    this.#fixed(t, s, fixed, now);
  }

  /** So don de kem tin loi; web khong tra loi thi bo qua. */
  async #orders(api: HealthApi): Promise<Orders> {
    try {
      const [day, list] = await Promise.all([api.day(0), api.trouble()]);
      return {running: day.running, failed: list.filter(o => o.kind === 'failed' && o.at > Date.now() - HOUR && o.why !== 'nội dung bị từ chối').length};
    } catch {
      return null;
    }
  }

  #fixed(t: Target, s: State, list: Bad[], now: number) {
    // Muc can de y ma nhom khong nhan tin thi cung khong bao het
    const l = list.filter(b => !b.soft || cfgOf(s).send.warn);
    if (l.length) push(s, now, 'ok', [`🟢 ${t.name} đã ổn lại`, ...l.map(b => `• ${b.label} (sau ${span(now - b.since)})`)].join('\n'));
  }

  /** Vua deploy hoac vua doi secret: kiem tra het ngay va bao ket qua, du tot hay xau. */
  async #newVersion(t: Target, s: State, v: {id: string; tag: string}, now: number) {
    const first = s.version === null;
    const api = t.api(this.env);
    const all = await this.#checks(t, api, JOBS);
    // Loi thoang qua: thu lai rieng nhom hong mot lan truoc khi bao
    const again = [...all].filter(([, c]) => c.some(x => !x.ok && !x.soft)).map(([j]) => j);
    if (again.length) for (const [j, c] of await this.#checks(t, api, again)) all.set(j, c);

    const old = s.bad;
    s.bad = Object.fromEntries(Object.entries(old).filter(([, b]) => b.job === 'probe'));
    const bad: string[] = [];
    let total = 0;
    for (const [job, checks] of all) {
      s.last[job] = {at: now, checks};
      s.due[job] = now + (checks.some(c => c.again) ? RETRY : checks.some(c => !c.ok) ? Math.min(EVERY[job], 30 * MIN) : EVERY[job]);
      for (const c of checks) {
        total++;
        if (c.ok) continue;
        s.bad[c.key] = {job, label: c.label, note: c.note ?? '', soft: !!c.soft, fails: 2, since: old[c.key]?.since ?? now, told: now, by: old[c.key]?.by};
        bad.push(`${c.soft ? '🟡' : '🔴'} ${line(c.label, c.note)}`);
      }
    }
    s.pending = null;
    // Bai thu lan truoc hong: ban moi co the da sua, thu lai luon
    if (s.bad.probe) s.probe.due = now;
    const title = first ? 'Bắt đầu theo dõi' : v.tag && v.tag !== s.tag ? `Lên bản mới: ${v.tag}` : 'Vừa đổi key, đổi cấu hình hoặc deploy lại';
    addEvent(s, {at: now, tone: 'info', title, note: `Kiểm tra: ${total - bad.length}/${total} mục đạt`});
    for (const [key, b] of Object.entries(s.bad)) if (b.job !== 'probe' && !old[key]?.told) addEvent(s, badEvent(b, now));
    const gone = Object.entries(old).filter(([key, b]) => b.told && !s.bad[key]).map(([, b]) => b);
    for (const b of gone) addEvent(s, fixedEvent(b, now));
    const fresh = !!v.tag && v.tag !== s.tag;
    const sha = v.tag.slice(0, 7);
    const news = fresh ? changes(await api.release().catch(() => null), sha, s.tag.slice(0, 7)) : null;
    if (fresh) s.news = news ? {sha, text: news.text} : undefined;
    const by = /^\w{7} ([^:]+):/.exec(v.tag)?.[1];
    const what = first ? `👀 Bắt đầu theo dõi ${t.name}` : fresh ? `🚀 ${t.name} vừa lên bản mới${news ? '' : `: ${v.tag}`}` : `🔑 ${t.name} vừa đổi key, đổi cấu hình hoặc deploy lại`;
    s.version = v.id;
    s.tag = v.tag || s.tag;
    const keys = Object.keys(s.bad).filter(k => s.bad[k].job !== 'probe');
    // Co loi chua ai nhan thi la tin loi: luon gui, du da tat tin ban moi
    const {send} = cfgOf(s);
    const kind = keys.some(k => !s.bad[k].soft && !s.bad[k].by) ? 'bad' : !send.version && keys.some(k => s.bad[k].soft) ? 'warn' : 'version';
    if (!send.version) this.#fixed(t, s, gone, now);
    const todo = todos(faults(s, keys), {...t, id: siteId(t)});
    const told = !first && news;
    push(s, now, kind, [what, ...(told ? [...(by ? [`${by} đưa lên`] : []), '', news.text, ''] : []), bad.length ? `Kiểm tra: ${total - bad.length}/${total} mục đạt` : `✅ Kiểm tra: ${total}/${total} mục đạt`, ...bad, ...(todo.lines.length ? ['', 'Cần làm', ...todo.lines] : [])].join('\n'), keys,
      {bold: [what, 'Cần làm', ...(told ? news.bold : [])], links: [...(told && news.url ? [{text: 'Xem code thay đổi', url: news.url}] : []), ...(keys.length ? [...todo.links, boardLink(t)] : [])]});
  }

  async #checks(t: Target, api: HealthApi, jobs: Job[]): Promise<Map<Job, HealthCheck[]>> {
    const run = async (job: Job): Promise<HealthCheck[]> => {
      if (job === 'web') return webChecks(t.origin, () => api.shareCode().catch(() => null));
      try {
        const own = await api.check([job]);
        if (job !== 'keys' || siteId(t) !== WALLET_SITE) return own;
        await this.#spent(this.#s);
        return [...own, walletCheck(this.#s.wallet, this.#s.spent ?? {})];
      } catch {
        return [{key: `rpc-${job}`, label: `Tự kiểm tra (${job})`, ok: false, note: 'worker không trả lời'}];
      }
    };
    return new Map(await Promise.all(jobs.map(async j => [j, await run(j)] as const)));
  }

  /** Cap nhat trang thai mot nhom; loi moi can bao vao `news`, het loi vao `fixed`. */
  #note(s: State, job: Job | 'probe', checks: HealthCheck[], now: number, news: Bad[], fixed: Bad[]) {
    s.last[job] = {at: now, checks};
    const bad = new Set(checks.filter(c => !c.ok).map(c => c.key));
    let unsure = false;
    for (const c of checks) {
      if (c.ok) continue;
      const old = s.bad[c.key];
      const b: Bad = {job, label: c.label, note: c.note ?? '', soft: !!c.soft, fails: (old?.fails ?? 0) + 1, since: old?.since ?? now, told: old?.told ?? null, msg: old?.msg, by: old?.by, hush: old?.hush};
      s.bad[c.key] = b;
      const wait = b.soft ? cfgOf(s).remindWarn : cfgOf(s).remindBad;
      const worse = !!old?.told && old.soft && !b.soft;
      if (worse) b.by = undefined;
      if (b.fails < 2 && !c.now) unsure = true;
      else if (!b.told || worse || (!b.by && wait > 0 && now - b.told >= wait * HOUR)) {
        if (!b.told || worse) addEvent(s, badEvent(b, now));
        b.told = now;
        news.push(b);
      }
    }
    for (const [key, b] of Object.entries(s.bad)) {
      if (b.job !== job || bad.has(key)) continue;
      if (b.told) {
        fixed.push(b);
        addEvent(s, fixedEvent(b, now));
      }
      delete s.bad[key];
    }
    if (job !== 'probe') s.due[job] = now + (unsure || checks.some(c => c.again) ? RETRY : bad.size ? Math.min(EVERY[job], 30 * MIN) : EVERY[job]);
  }

  /** Bai hat thu: tao that tu loi toi email, ~0,13 USD moi lan. */
  async #probe(t: Target, api: HealthApi, s: State, now: number, news: Bad[], fixed: Bad[]) {
    const p = s.probe;
    const end = async (note: string | null, done?: string) => {
      p.id = null;
      p.due = nextProbe(now, cfgOf(s).probeAt);
      await api.probeEnd().catch(() => {});
      this.#note(s, 'probe', [{key: 'probe', label: PROBE_LABEL, ok: !note, now: true, note: note ?? done}], now, news, fixed);
    };
    if (!p.id) {
      // Vi het tien thi chac chan hong: doi nap xong roi thu
      if (!cfgOf(s).probe || p.due > now || (s.bad.wallet && !s.bad.wallet.soft && !/video bạn hát/.test(s.bad.wallet.note))) return;
      try {
        p.id = await api.probeStart();
        p.startedAt = now;
      } catch {
        await end('không tạo được đơn');
      }
      return;
    }
    const r = await api.probeState(p.id).catch(() => null);
    if (r?.state === 'ok') {
      await end(null, `xong sau ${took(r.ms)}`);
      addEvent(s, {at: now, tone: 'ok', title: 'Bài hát thử xong', note: `${took(r.ms)}, đã nhận email`});
      push(s, now, 'probe', `🎵 ${t.name}: bài hát thử hôm nay xong sau ${took(r.ms)}, đã nhận email.`);
    } else if (r?.state === 'failed') await end(`hỏng ở bước “${r.step}”${r.note ? `, ${r.note}` : ''}`);
    else if (now - p.startedAt > PROBE_MAX) await end(`quá ${PROBE_MAX / MIN} phút chưa xong${r ? `, kẹt ở bước “${r.step}”` : ''}`);
  }

  async #flush(t: Target, s: State) {
    const token = this.env.TELEGRAM_BOT_TOKEN;
    const id = siteId(t);
    while (s.outbox.length) {
      const m = s.outbox[0];
      console.log(m.text);
      if (token && this.env.TELEGRAM_CHAT_ID) {
        // Nhom co chia chu de va bot duoc tao chu de: moi ban mot chu de rieng
        if (s.thread === undefined) {
          const chat = await tg(token, 'getChat', {chat_id: this.#chat(s)});
          s.thread = chat.result?.is_forum ? ((await tg(token, 'createForumTopic', {chat_id: this.#chat(s), name: t.name})).result?.message_thread_id ?? 0) : 0;
        }
        // Loi da het hoac da co nguoi nhan thi khoi gan nut
        const open = (m.keys ?? []).filter(k => s.bad[k] && !s.bad[k].by);
        const text = m.text.slice(0, 4000);
        const links = (m.links ?? []).map(l => [l]);
        const rows = [...links, ...(open.length ? [[{text: '✋ Tôi xử lý', callback_data: `take:${id}`}]] : [])];
        const r = await tg(token, 'sendMessage', {
          chat_id: this.#chat(s), text, entities: boldAt(text, m.bold), disable_notification: !m.loud, link_preview_options: {is_disabled: true},
          ...(s.thread ? {message_thread_id: s.thread} : {}),
          ...(rows.length ? {reply_markup: {inline_keyboard: rows}} : {}),
        });
        if (r.parameters?.migrate_to_chat_id && r.parameters.migrate_to_chat_id !== s.chat) {
          this.#move(s, r.parameters.migrate_to_chat_id);
          continue;
        }
        if (s.bot) s.bot.ok = r.ok;
        if (!r.ok) {
          // Chu de bi xoa: lan sau gui vao nhom chung
          if (r.error_code === 400 && s.thread) s.thread = 0;
          break;
        }
        for (const k of open) if (s.bad[k]) s.bad[k].msg = r.result.message_id;
      }
      s.outbox.shift();
    }
    s.outbox = s.outbox.slice(-20);
  }

  #chat = (s: State) => s.chat ?? this.env.TELEGRAM_CHAT_ID;
}

const same = (a: string, b: string) => a.length === b.length && [...a].reduce((d, ch, i) => d | (ch.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0;

const who = (from?: {first_name?: string; last_name?: string}) => [from?.first_name, from?.last_name].filter(Boolean).join(' ').slice(0, 40) || 'Ai đó';

/** Telegram goi vao day khi co lenh hoac bam nut. */
async function telegramUpdate(u: any, env: Env, token: string) {
  const watch = (id: string) => env.WATCH.get(env.WATCH.idFromName(id));
  if (u.message?.migrate_to_chat_id) {
    await Promise.all(Object.keys(TARGETS).map(id => watch(id).moved(u.message.chat.id, u.message.migrate_to_chat_id)));
    return;
  }
  const [, cmd, arg] = /^\/([a-z]+)(?:@\w+)?(?:\s+([^\n]{0,40}))?/.exec(u.message?.text ?? '') ?? [];
  if (cmd) {
    const chat = u.message.chat.id;
    const out = (await Promise.all(Object.keys(TARGETS).map(id => watch(id).command(id, chat, cmd, arg, who(u.message.from))))).filter(Boolean);
    if (out.length) await tg(token, 'sendMessage', {chat_id: chat, text: out.join('\n\n').slice(0, 4000), link_preview_options: {is_disabled: true}, ...(u.message.is_topic_message ? {message_thread_id: u.message.message_thread_id} : {})});
    return;
  }
  const q = u.callback_query;
  const id = /^take:(\w+)$/.exec(q?.data ?? '')?.[1];
  if (!q?.message || !id || !Object.hasOwn(TARGETS, id)) return;
  const r = await watch(id).take(q.message.chat.id, q.message.message_id, who(q.from));
  if (!r) return;
  await Promise.all([
    tg(token, 'answerCallbackQuery', {callback_query_id: q.id, text: r.toast}),
    // Giu chu dam va cac nut mo trang, chi bo nut nhan viec
    tg(token, 'editMessageText', {chat_id: q.message.chat.id, message_id: q.message.message_id, entities: q.message.entities, link_preview_options: {is_disabled: true},
      reply_markup: {inline_keyboard: (q.message.reply_markup?.inline_keyboard ?? []).filter((row: any[]) => row.every(b => b.url))},
      text: `${q.message.text ?? ''}${r.by ? `\n\n👤 ${r.by} đang xử lý` : '\n\n✔ Không còn hiệu lực'}`}),
  ]);
}

export default {
  async scheduled(_: ScheduledController, env: Env, ctx: ExecutionContext) {
    for (const id of Object.keys(TARGETS)) ctx.waitUntil(env.WATCH.get(env.WATCH.idFromName(id)).tick(id));
  },

  /** Chi mo cho Telegram; moi thu khac 404. */
  async fetch(req: Request, env: Env): Promise<Response> {
    const token = env.TELEGRAM_BOT_TOKEN;
    const no = new Response(null, {status: 404});
    if (!token || req.method !== 'POST' || new URL(req.url).pathname !== '/telegram') return no;
    if (!same(req.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '', await hookSecret(token))) return no;
    // Luon tra 200: tra loi thi Telegram gui lai mai
    await req.json().then(u => telegramUpdate(u, env, token)).catch(() => console.error('telegram: tin khong xu ly duoc'));
    return new Response('ok');
  },
};
