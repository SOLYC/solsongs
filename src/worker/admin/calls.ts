// Luot goi, loi, thoi gian tra loi cua tung dich vu; ngan sach AI thang.
import {type BudgetView, type CallRow, type CallsView, SPEND_LABEL, type SpendKind} from '../../shared/admin';
import {loadBot, saveBot} from '../health';
import {parseSettings} from '../../shared/watchSettings';
import type {Env} from '../pipeline';
import {walletUsd} from '../runninghub';
import {mockLogin} from './access';
import {AdminError, audit, body, type Ctx, has, need} from './guard';
import {periodDays, periodStart} from './payments';
import {monthParts} from './reports';

const NAME: Record<string, string> = {runninghub: 'RunningHub', openai: 'OpenAI', modal: 'Modal'};
type Raw = {provider: string; kind: SpendKind; calls: number; fails: number; tokens: number; usd: number};
export async function callsView(c: Ctx) {
  await need(c, 'R04', 'Xem lượt gọi và lỗi');
  const from = periodStart(periodDays(c.req.query('days')));
  const db = c.env.DB;
  const [rows, mid, errs, since] = await Promise.all([
    db.prepare('SELECT provider, kind, COUNT(*) AS calls, SUM(ok = 0) AS fails, SUM(tokens) AS tokens, SUM(usd) AS usd FROM api_calls WHERE at >= ? GROUP BY provider, kind ORDER BY calls DESC').bind(from).all<Raw>(),
    db.prepare(`SELECT provider, kind, ms FROM (SELECT provider, kind, ms, ROW_NUMBER() OVER (PARTITION BY provider, kind ORDER BY ms) AS r, COUNT(*) OVER (PARTITION BY provider, kind) AS n
      FROM api_calls WHERE at >= ? AND ok = 1 AND ms IS NOT NULL) WHERE r = (n + 1) / 2`).bind(from).all<{provider: string; kind: string; ms: number}>(),
    db.prepare('SELECT provider, kind, error, COUNT(*) AS n FROM api_calls WHERE at >= ? AND ok = 0 GROUP BY provider, kind, error ORDER BY n DESC').bind(from).all<{provider: string; kind: string; error: string; n: number}>(),
    db.prepare('SELECT MIN(at) AS at FROM api_calls').first<{at: number | null}>(),
  ]);
  const same = (r: Raw) => (x: {provider: string; kind: string}) => x.provider === r.provider && x.kind === r.kind;
  return c.json({
    since: since!.at,
    rows: rows.results.map(r => ({
      name: `${NAME[r.provider] ?? r.provider} · ${(SPEND_LABEL[r.kind] ?? r.kind).toLowerCase()}`, calls: r.calls, fails: r.fails, tokens: r.tokens, usd: r.usd, midMs: mid.results.find(same(r))?.ms ?? null,
      errors: errs.results.filter(same(r)).slice(0, 3).map(e => `${e.error} (${e.n})`),
    }) satisfies CallRow),
  } satisfies CallsView);
}

async function budget(c: Ctx): Promise<BudgetView> {
  const [{settings: s}, month, wallet] = await Promise.all([
    loadBot(c.env, mockLogin(c.env)), monthParts(c.env),
    c.env.RUNNINGHUB_API_KEY ? Promise.race([walletUsd(c.env.RUNNINGHUB_API_KEY).catch(() => null), new Promise<null>(ok => setTimeout(() => ok(null), 5000))]) : null,
  ]);
  return {budget: s.budget, walletLow: s.walletLow, walletEmpty: s.walletEmpty, ...month, wallet, canEdit: has(c.get('staff'), 'R03'), demo: mockLogin(c.env)};
}
export async function budgetView(c: Ctx) {
  await need(c, 'R04', 'Xem ngân sách AI');
  return c.json(await budget(c));
}
export async function saveBudget(c: Ctx) {
  await need(c, 'R03', 'Đổi ngân sách AI');
  const b = await body(c);
  const demo = mockLogin(c.env);
  const old = (await loadBot(c.env, demo)).settings;
  const next = parseSettings({...old, budget: b.budget, walletLow: b.walletLow, walletEmpty: b.walletEmpty});
  if (typeof next === 'string') throw new AdminError(next);
  const say = (s: typeof old) => `ngân sách ${s.budget ? `$${s.budget}` : 'không đặt'}, ví vàng $${s.walletLow}, ví đỏ $${s.walletEmpty}`;
  await audit(c, {perm: 'R03', action: 'Đổi ngân sách và ngưỡng ví', from: say(old), to: say(next)});
  await saveBot(c.env, {settings: next, saved: {by: c.get('staff').name, at: Date.now()}, ...(demo ? {demo} : {})});
  return c.json(await budget(c));
}
