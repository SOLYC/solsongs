// Nha cung cap, so du va chi tieu tung key. Khong bao gio tra gia tri key: chi noi da dat hay chua.
import {type AiView, type Badge, type KeySpend, SPEND_LABEL, type SpendKind} from '../../shared/admin';
import {type BoardState, readBoard} from '../../shared/health';
import {loadBoard} from '../health';
import {paymentConfig} from '../payment';
import {walletUsd} from '../runninghub';
import {keyTag, type Provider, vnDay} from '../spend';
import {type Ctx, need} from './guard';
import {periodDays, periodStart} from './payments';

const LOOK: Record<BoardState, Badge> = {ok: {tone: 'ok', text: 'Đang chạy'}, warn: {tone: 'warn', text: 'Để ý'}, bad: {tone: 'bad', text: 'Lỗi'}, retry: {tone: 'none', text: 'Đang thử lại'}, wait: {tone: 'none', text: 'Chưa kiểm tra'}};
const RANK: BoardState[] = ['bad', 'warn', 'retry', 'wait', 'ok'];
const NAME: Record<Provider, string> = {runninghub: 'RunningHub', openai: 'OpenAI'};
type Line = {provider: Provider; key_tag: string; kind: SpendKind; first: string; last: string; total: number; period: number; calls: number; tokens: number};

export async function aiView(c: Ctx) {
  await need(c, 'R04', 'Xem AI & API');
  const env = c.env;
  const from = vnDay(periodStart(periodDays(c.req.query('days'))));
  const [board, usd, rhTag, oaTag, spend] = await Promise.all([
    loadBoard(env),
    env.RUNNINGHUB_API_KEY ? Promise.race([walletUsd(env.RUNNINGHUB_API_KEY).catch(() => null), new Promise<null>(ok => setTimeout(() => ok(null), 5000))]) : null,
    keyTag(env, 'runninghub'), keyTag(env, 'openai'),
    env.DB.prepare(`SELECT provider, key_tag, kind, MIN(day) AS first, MAX(day) AS last, SUM(usd) AS total, COALESCE(SUM(CASE WHEN day >= ?1 THEN usd END), 0) AS period,
      COALESCE(SUM(CASE WHEN day >= ?1 THEN calls END), 0) AS calls, COALESCE(SUM(CASE WHEN day >= ?1 THEN tokens_in + tokens_out END), 0) AS tokens FROM api_spend GROUP BY provider, key_tag, kind`).bind(from).all<Line>(),
  ]);
  const items = board && !readBoard(board).lost ? board.groups.flatMap(g => g.items) : [];
  /** Tinh trang xau nhat trong cac muc kiem tra cua dich vu nay. */
  const state = (set: boolean, ...keys: string[]): {state: Badge; note: string | null} => {
    if (!set) return {state: {tone: 'none', text: 'Chưa dùng được'}, note: null};
    const hit = items.filter(i => keys.includes(i.key)).sort((a, b) => RANK.indexOf(a.state) - RANK.indexOf(b.state))[0];
    return hit ? {state: LOOK[hit.state], note: hit.state === 'ok' ? null : (hit.note ?? null)} : {state: {tone: 'none', text: 'Chưa rõ'}, note: null};
  };
  const pay = paymentConfig(env as unknown as Record<string, unknown>);
  const row = (name: string, use: string, keySet: boolean, balance: string | null, ...keys: string[]) => ({name, use, keySet, balance, ...state(keySet, ...keys)});
  const providers: AiView['providers'] = [
    row('RunningHub', 'Tạo nhạc, tách giọng, quay video', !!rhTag, usd === null ? null : `$${usd.toFixed(2)}`, 'wallet', 'rh-llm'),
    row('OpenAI', 'Viết lời, soát ảnh, nghe lời', !!oaTag, null, 'openai'),
    row('Modal', 'Ghép video, đổi giọng', !!env.SVC_TOKEN && !!(env.SLIDES_URL || env.LIPSYNC_URL), null, 'modal-svc', 'modal-slides', 'modal-lipsync'),
    {name: 'VNPAY', use: 'Thanh toán', keySet: !!pay.config, balance: null, note: pay.simulated ? 'Bản này thanh toán giả lập' : null, state: pay.simulated ? {tone: 'none', text: 'Giả lập'} : pay.config ? {tone: 'none', text: 'Không tự kiểm tra'} : {tone: 'none', text: 'Chưa dùng được'}},
    row('Gmail', 'Gửi email', c.get('mailSet'), null, 'gmail'),
  ];
  const keys: KeySpend[] = [];
  for (const [p, tag] of [['runninghub', rhTag], ['openai', oaTag]] as const) {
    const mine = spend.results.filter(r => r.provider === p);
    // Key dang dung luon hien, ke ca khi chua co luot goi nao
    for (const t of new Set([...(tag ? [tag] : []), ...mine.map(r => r.key_tag)])) {
      const l = mine.filter(r => r.key_tag === t);
      const sum = (k: 'total' | 'period' | 'calls') => l.reduce((n, r) => n + r[k], 0);
      keys.push({
        name: t === tag ? 'Key đang dùng' : 'Key trước', provider: NAME[p], current: t === tag, from: l.map(r => r.first).sort()[0] ?? null, to: l.map(r => r.last).sort().at(-1) ?? null,
        total: sum('total'), period: sum('period'), calls: sum('calls'), lines: l.filter(r => r.calls).sort((a, b) => b.period - a.period).map(r => ({label: SPEND_LABEL[r.kind] ?? r.kind, calls: r.calls, usd: r.period, tokens: r.tokens})),
      });
    }
  }
  return c.json({providers, keys, site: new URL(env.APP_BASE_URL ?? 'http://local').hostname} satisfies AiView);
}
