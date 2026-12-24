// Watchdog: moi phut thuc day, kiem tra nhung gi toi han, chi nhan vao nhom khi co chuyen.
import {DurableObject} from 'cloudflare:workers';
import type {HealthApi, HealthCheck, HealthGroup} from '../shared/health';
import {post} from './chat';
import {webChecks} from './web';

type Env = {WATCH: DurableObjectNamespace<Watch>; ALERT_WEBHOOK?: string; V1: HealthApi};
type Target = {name: string; origin: string; api: (env: Env) => HealthApi};

/** Cac ban dang theo doi. Them live: {name: 'solsong.ai', origin: 'https://solsong.ai', api: env => env.LIVE}. */
const TARGETS: Record<string, Target> = {
  v1: {name: 'v1.solsong.ai', origin: 'https://v1.solsong.ai', api: env => env.V1},
};

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

type Job = 'web' | HealthGroup;
/** Modal thua: moi lan goi la danh thuc may, tinh tien toi khi may ngu lai (~5 phut). */
const EVERY: Record<Job, number> = {web: 5 * MIN, data: 5 * MIN, keys: 30 * MIN, llm: 30 * MIN, orders: 30 * MIN, modal: 6 * HOUR};
const JOBS = Object.keys(EVERY) as Job[];
/** Loi lan dau: thu lai som de xac nhan. */
const RETRY = 2 * MIN;
const REMIND = 6 * HOUR;
/** Bai hat thu moi ngay luc 7:00 gio VN. */
const PROBE_HOUR_UTC = 0;
const PROBE_MAX = 30 * MIN;

type Bad = {job: Job | 'probe'; label: string; note: string; soft: boolean; fails: number; since: number; told: number | null};
type State = {
  version: string | null;
  tag: string;
  /** Ban moi thay lan dau; phut sau van thay moi tinh (luc dang deploy hai ban chay xen ke). */
  pending: string | null;
  due: Partial<Record<Job, number>>;
  bad: Record<string, Bad>;
  probe: {due: number; id: string | null; startedAt: number};
  /** Tin chua gui duoc. */
  outbox: string[];
};

const nextProbe = (now: number) => {
  const d = new Date(now);
  const at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), PROBE_HOUR_UTC);
  return at > now ? at : at + DAY;
};
const line = (label: string, note?: string) => (note ? `${label}: ${note}` : label);
const span = (ms: number) => (ms < HOUR ? `${Math.max(1, Math.round(ms / MIN))} phút` : ms < DAY ? `${Math.round(ms / HOUR)} giờ` : `${Math.round(ms / DAY)} ngày`);
const took = (ms: number) => `${Math.floor(ms / MIN)} phút ${Math.round((ms % MIN) / 1000)} giây`;

export class Watch extends DurableObject<Env> {
  #busy = false;

  async tick(id: string, now = Date.now()): Promise<void> {
    // Lan truoc con dang cho may cham: bo qua phut nay
    if (this.#busy) return;
    this.#busy = true;
    try {
      const s: State = (await this.ctx.storage.get<State>('s')) ?? {version: null, tag: '', pending: null, due: {}, bad: {}, probe: {due: nextProbe(now), id: null, startedAt: 0}, outbox: []};
      const before = JSON.stringify(s);
      await this.#run(TARGETS[id], s, now);
      await this.#flush(s);
      if (JSON.stringify(s) !== before) await this.ctx.storage.put('s', s);
    } finally {
      this.#busy = false;
    }
  }

  async #run(t: Target, s: State, now: number) {
    const api = t.api(this.env);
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

    const hard = news.filter(b => !b.soft);
    const soft = news.filter(b => b.soft);
    if (hard.length) s.outbox.push([`🔴 ${t.name} đang có lỗi`, ...hard.map(b => `• ${line(b.label, b.note)}${b.fails > 2 && now - b.since > HOUR ? ` (đã ${span(now - b.since)})` : ''}`)].join('\n'));
    if (soft.length) s.outbox.push([`🟡 ${t.name} cần để ý`, ...soft.map(b => `• ${line(b.label, b.note)}`)].join('\n'));
    if (fixed.length) s.outbox.push([`🟢 ${t.name} đã ổn lại`, ...fixed.map(b => `• ${b.label} (sau ${span(now - b.since)})`)].join('\n'));
  }

  /** Vua deploy hoac vua doi secret: kiem tra het ngay va bao ket qua, du tot hay xau. */
  async #newVersion(t: Target, s: State, v: {id: string; tag: string}, now: number) {
    const first = s.version === null;
    const api = t.api(this.env);
    const all = await this.#checks(t, api, JOBS);
    // Loi thoang qua: thu lai rieng nhom hong mot lan truoc khi bao
    const again = [...all].filter(([, c]) => c.some(x => !x.ok && !x.soft)).map(([j]) => j);
    if (again.length) for (const [j, c] of await this.#checks(t, api, again)) all.set(j, c);

    s.bad = Object.fromEntries(Object.entries(s.bad).filter(([, b]) => b.job === 'probe'));
    const bad: string[] = [];
    let total = 0;
    for (const [job, checks] of all) {
      s.due[job] = now + (checks.some(c => !c.ok) ? Math.min(EVERY[job], 30 * MIN) : EVERY[job]);
      for (const c of checks) {
        total++;
        if (c.ok) continue;
        s.bad[c.key] = {job, label: c.label, note: c.note ?? '', soft: !!c.soft, fails: 2, since: now, told: now};
        bad.push(`${c.soft ? '🟡' : '🔴'} ${line(c.label, c.note)}`);
      }
    }
    s.pending = null;
    // Bai thu lan truoc hong: ban moi co the da sua, thu lai luon
    if (s.bad.probe) s.probe.due = now;
    const what = first ? `👀 Bắt đầu theo dõi ${t.name}` : v.tag && v.tag !== s.tag ? `🚀 ${t.name} vừa lên bản mới: ${v.tag}` : `🔑 ${t.name} vừa đổi key, đổi cấu hình hoặc deploy lại`;
    s.version = v.id;
    s.tag = v.tag || s.tag;
    s.outbox.push([what, bad.length ? `Kiểm tra: ${total - bad.length}/${total} mục đạt` : `✅ Kiểm tra: ${total}/${total} mục đạt`, ...bad].join('\n'));
  }

  async #checks(t: Target, api: HealthApi, jobs: Job[]): Promise<Map<Job, HealthCheck[]>> {
    const run = async (job: Job): Promise<HealthCheck[]> => {
      if (job === 'web') return webChecks(t.origin, () => api.shareCode().catch(() => null));
      try {
        return await api.check([job]);
      } catch {
        return [{key: `rpc-${job}`, label: `Tự kiểm tra (${job})`, ok: false, note: 'worker không trả lời'}];
      }
    };
    return new Map(await Promise.all(jobs.map(async j => [j, await run(j)] as const)));
  }

  /** Cap nhat trang thai mot nhom; loi moi can bao vao `news`, het loi vao `fixed`. */
  #note(s: State, job: Job | 'probe', checks: HealthCheck[], now: number, news: Bad[], fixed: Bad[]) {
    const bad = new Set(checks.filter(c => !c.ok).map(c => c.key));
    let unsure = false;
    for (const c of checks) {
      if (c.ok) continue;
      const old = s.bad[c.key];
      const b: Bad = {job, label: c.label, note: c.note ?? '', soft: !!c.soft, fails: (old?.fails ?? 0) + 1, since: old?.since ?? now, told: old?.told ?? null};
      s.bad[c.key] = b;
      const worse = !!old?.told && old.soft && !b.soft;
      if (b.fails < 2 && !c.now) unsure = true;
      else if (!b.told || worse || now - b.told >= (b.soft ? DAY : REMIND)) {
        b.told = now;
        news.push(b);
      }
    }
    for (const [key, b] of Object.entries(s.bad)) {
      if (b.job !== job || bad.has(key)) continue;
      if (b.told) fixed.push(b);
      delete s.bad[key];
    }
    if (job !== 'probe') s.due[job] = now + (unsure ? RETRY : bad.size ? Math.min(EVERY[job], 30 * MIN) : EVERY[job]);
  }

  /** Bai hat thu: tao that tu loi toi email, ~0,13 USD moi lan. */
  async #probe(t: Target, api: HealthApi, s: State, now: number, news: Bad[], fixed: Bad[]) {
    const p = s.probe;
    const end = async (note: string | null) => {
      p.id = null;
      p.due = nextProbe(now);
      await api.probeEnd().catch(() => {});
      this.#note(s, 'probe', [{key: 'probe', label: 'Tạo thử một bài hát', ok: !note, now: true, note: note ?? undefined}], now, news, fixed);
    };
    if (!p.id) {
      // Vi het tien thi chac chan hong: doi nap xong roi thu
      if (p.due > now || (s.bad.wallet && !s.bad.wallet.soft)) return;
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
      await end(null);
      s.outbox.push(`🎵 ${t.name}: bài hát thử hôm nay xong sau ${took(r.ms)}, đã nhận email.`);
    } else if (r?.state === 'failed') await end(`hỏng ở bước “${r.step}”${r.note ? `, ${r.note}` : ''}`);
    else if (now - p.startedAt > PROBE_MAX) await end(`quá ${PROBE_MAX / MIN} phút chưa xong${r ? `, kẹt ở bước “${r.step}”` : ''}`);
  }

  async #flush(s: State) {
    const hook = this.env.ALERT_WEBHOOK;
    while (s.outbox.length) {
      console.log(s.outbox[0]);
      if (hook && !(await post(hook, s.outbox[0]))) break;
      s.outbox.shift();
    }
    s.outbox = s.outbox.slice(-20);
  }
}

export default {
  async scheduled(_: ScheduledController, env: Env, ctx: ExecutionContext) {
    for (const id of Object.keys(TARGETS)) ctx.waitUntil(env.WATCH.get(env.WATCH.idFromName(id)).tick(id));
  },
};
