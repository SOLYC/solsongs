// So chi tieu theo key. RunningHub va OpenAI khong tra chi tieu cua tung key qua API (OpenAI can key quan tri rieng),
// nen app tu cong so tien cua moi luot goi vao bang api_spend. Ghi hong thi bo qua: khong duoc lam hong viec tao bai.
import type {SpendKind} from '../shared/admin';
import type {Env} from './pipeline';

export type Provider = 'runninghub' | 'openai';
/** OpenAI whisper-1, USD moi phut am thanh. */
export const WHISPER_USD_PER_MIN = 0.006;

export const vnDay = (t = Date.now()) => new Date(t + 7 * 3600_000).toISOString().slice(0, 10);

/** Dau van tay cua key dang dung, de biet doi key luc nao. null: chua dat key. */
export async function keyTag(env: Env, p: Provider): Promise<string | null> {
  const k = (p === 'openai' ? env.OPENAI_API_KEY : env.RUNNINGHUB_API_KEY)?.trim();
  if (!k) return null;
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(k)));
  return [...h.slice(0, 5)].map(x => x.toString(16).padStart(2, '0')).join('');
}

export async function logSpend(env: Env, p: Provider, kind: SpendKind, usd: number, tokens: {input: number; output: number} = {input: 0, output: 0}) {
  try {
    await env.DB.prepare(`INSERT INTO api_spend (day, provider, key_tag, kind, calls, usd, tokens_in, tokens_out) VALUES (?, ?, ?, ?, 1, ?, ?, ?)
      ON CONFLICT(day, provider, key_tag, kind) DO UPDATE SET calls = calls + 1, usd = usd + excluded.usd, tokens_in = tokens_in + excluded.tokens_in, tokens_out = tokens_out + excluded.tokens_out`)
      .bind(vnDay(), p, (await keyTag(env, p)) ?? '', kind, usd, tokens.input, tokens.output).run();
  } catch (e) {
    console.warn('spend_log_failed', e instanceof Error ? e.message : String(e));
  }
}
