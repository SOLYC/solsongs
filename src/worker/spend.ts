// So chi tieu theo key. RunningHub va OpenAI khong tra chi tieu cua tung key qua API (OpenAI can key quan tri rieng),
// nen app tu cong so tien cua moi luot goi vao bang api_spend. Ghi hong thi bo qua: khong duoc lam hong viec tao bai.
import type {SpendKind} from '../shared/admin';
import type {Env} from './pipeline';

export type Provider = 'runninghub' | 'openai' | 'modal';
/** GPU T4 tren Modal, USD moi giay chay (chua tinh luc khoi dong va cho). */
export const MODAL_T4_USD_PER_SEC = 0.00015;

export const vnDay = (t = Date.now()) => new Date(t + 7 * 3600_000).toISOString().slice(0, 10);

/** Dau van tay cua key dang dung, de biet doi key luc nao. null: chua dat key. */
export async function keyTag(env: Env, p: Provider): Promise<string | null> {
  const k = {openai: env.OPENAI_API_KEY, runninghub: env.RUNNINGHUB_API_KEY, modal: env.SVC_TOKEN}[p]?.trim();
  if (!k) return null;
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(k)));
  return [...h.slice(0, 5)].map(x => x.toString(16).padStart(2, '0')).join('');
}

/** `ms`: lam mat bao lau; co thi ghi ca vao so luot goi (muc Luot goi va loi). */
export async function logSpend(env: Env, p: Provider, kind: SpendKind, usd: number, tokens: {input: number; output: number} = {input: 0, output: 0}, ms?: number) {
  if (ms !== undefined) await logCall(env, p, kind, {ok: true, ms, usd, tokens: tokens.input + tokens.output});
  try {
    await env.DB.prepare(`INSERT INTO api_spend (day, provider, key_tag, kind, calls, usd, tokens_in, tokens_out) VALUES (?, ?, ?, ?, 1, ?, ?, ?)
      ON CONFLICT(day, provider, key_tag, kind) DO UPDATE SET calls = calls + 1, usd = usd + excluded.usd, tokens_in = tokens_in + excluded.tokens_in, tokens_out = tokens_out + excluded.tokens_out`)
      .bind(vnDay(), p, (await keyTag(env, p)) ?? '', kind, usd, tokens.input, tokens.output).run();
  } catch (e) {
    console.warn('spend_log_failed', e instanceof Error ? e.message : String(e));
  }
}

/** Loi goc co the lap lai noi dung khach: chi giu nhom loi. */
export function errorKind(e: unknown): string {
  const status = Number((e as {status?: unknown} | null)?.status) || 0;
  const m = `${status || ''} ${e instanceof Error ? e.message : String(e)}`;
  if (/insufficient|balance|top up|recharge|余额不足|hết tiền|no credits/i.test(m)) return 'hết tiền';
  if (/security audit|moderation|kiểm duyệt|content policy/i.test(m)) return 'nội dung bị từ chối';
  if (/quá \d+ (giây|phút)|timeout|timed out|aborted/i.test(m)) return 'quá giờ';
  if (/\bbusy\b|overload|负载较高|quá tải/i.test(m)) return 'nhà cung cấp quá tải';
  const http = /\b([45]\d\d)\b/.exec(m);
  return http ? `lỗi ${http[1]}` : 'lỗi khác';
}
type Call = {ok: boolean; ms?: number; usd?: number; tokens?: number; error?: string};
async function logCall(env: Env, p: Provider, kind: SpendKind, c: Call) {
  try {
    await env.DB.prepare('INSERT INTO api_calls (id, at, provider, kind, ok, ms, tokens, usd, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), Date.now(), p, kind, c.ok ? 1 : 0, c.ms === undefined ? null : Math.max(0, Math.round(c.ms)), c.tokens ?? 0, c.usd ?? 0, c.error ?? null).run();
  } catch (e) {
    console.warn('call_log_failed', e instanceof Error ? e.message : String(e));
  }
}
/** Mot luot goi hong. */
export const logFail = (env: Env, p: Provider, kind: SpendKind, e: unknown, ms?: number) => logCall(env, p, kind, {ok: false, ms, error: errorKind(e)});
/** Chay mot buoc gui viec, hong thi ghi lai roi nem tiep. */
export async function tracked<T>(env: Env, kind: SpendKind, run: Promise<T>): Promise<T> {
  try {
    return await run;
  } catch (e) {
    await logFail(env, 'runninghub', kind, e);
    throw e;
  }
}
/** Cron: so luot goi chi giu 100 ngay. */
export const trimCalls = (env: Env) => env.DB.prepare('DELETE FROM api_calls WHERE at < ?').bind(Date.now() - 100 * 86400_000).run().then(() => {}, () => {});
