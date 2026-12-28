// Moi viec can LLM deu goi qua day (askLlm). Mot model duy nhat: GPT-6.2 Sol.
// Duong chinh la OpenAI goi thang (tam thoi, tu 2026-12-25, vi cong LLM cua RunningHub tra 502/504);
// hong thi sang RunningHub ban saver (re bang 35% gia goc), van cung model. Doi lai: MAIN = 'runninghub'.
// Do dac va ly do: docs/research/llm-sol.md
import {chatOpenAI} from './openai';
import {chatText, LlmError, type LlmUsage} from './runninghub';
import type {Env} from './pipeline';
import {logFail, logSpend, type Provider} from './spend';

const MAIN: 'openai' | 'runninghub' = 'openai';
const OPENAI_MODEL = 'gpt-6.2-sol';
/** Ban saver chi nhan kieu stream (chatText luon stream). */
const RH_MODEL = 'openai/gpt-6.2-sol-saver';

/**
 * effort: muc suy nghi. fast: che do nhanh, chi OpenAI co (gia gap doi). sec: qua chung nay giay thi bo, doi duong
 * (rhSec: han rieng cho RunningHub, cham hon). openaiFirst: luon goi OpenAI truoc, ke ca khi MAIN la RunningHub.
 * maxTokens tinh ca phan suy nghi.
 */
type Task = {effort: 'low' | 'medium'; fast?: boolean; sec: number; rhSec?: number; openaiFirst?: boolean; maxTokens: number};
const TASKS = {
  /** Viet va sua loi: medium it loi va loi hay hon han low. Saver viet 40-80 giay. */
  write: {effort: 'medium', fast: true, sec: 75, rhSec: 100, maxTokens: 10_000},
  analyze: {effort: 'low', sec: 20, maxTokens: 6000},
  direct: {effort: 'low', sec: 20, maxTokens: 6000},
  /** Soat anh chan dung: anh mat khach khong dua qua ban saver khi OpenAI con chay. */
  vision: {effort: 'low', sec: 25, openaiFirst: true, maxTokens: 4500},
  /** Kich ban MV (dang dong), chua do lai voi model nay. */
  script: {effort: 'medium', sec: 240, maxTokens: 24_000},
  /** Cau hoi ngan de biet duong goi con song. */
  probe: {effort: 'low', sec: 20, maxTokens: 1000},
} satisfies Record<string, Task>;
export type LlmTask = keyof typeof TASKS;
export type LlmAsk = {system: string; user: string; imageUrl?: string};
export type LlmReply = {text: string; usage: LlmUsage};

/** Loi tam thoi (may chu loi 5xx, qua tai 429, het gio, dut giua chung, mat ket noi): thu lai sau, khong tinh luot viet. */
export function isTransientLlm(e: unknown): boolean {
  if (e instanceof LlmError) return e.status === 0 || e.status === 429 || e.status >= 500;
  return e instanceof TypeError;
}

/** Bo sau `sec` giay. Het gio tinh la loi tam thoi. */
async function timed(sec: number, run: (signal: AbortSignal) => Promise<LlmReply>): Promise<LlmReply> {
  const signal = AbortSignal.timeout(sec * 1000);
  try {
    return await run(signal);
  } catch (e) {
    if (signal.aborted) throw new LlmError(`AI không trả lời kịp, quá ${sec} giây`, 0);
    throw e;
  }
}

/** USD moi 1 trieu token (vao, ra). Che do nhanh cua OpenAI gap doi. Xem docs/research/llm-sol.md. */
const PRICE = {openai: [2, 10], runninghub: [0.7, 3.5]} as const;
async function billed(env: Env, p: Provider, task: LlmTask, fast: boolean | undefined, run: Promise<LlmReply>): Promise<LlmReply> {
  const t0 = Date.now();
  // Cau hoi do cua watchdog van tinh tien (dong rieng 'probe'), nhung khong tinh vao ty le loi va thoi gian tra loi
  const real = task !== 'probe';
  const r = await run.catch(async e => {
    if (real) await logFail(env, p, 'llm', e, Date.now() - t0);
    throw e;
  });
  const [i, o] = PRICE[p];
  await logSpend(env, p, real ? 'llm' : 'probe', ((r.usage.input * i + r.usage.output * o) / 1e6) * (fast ? 2 : 1), r.usage, real ? Date.now() - t0 : undefined);
  return r;
}

export const viaOpenAI = (env: Env, task: LlmTask, ask: LlmAsk) => {
  const t: Task = TASKS[task];
  return billed(env, 'openai', task, t.fast, timed(t.sec, signal => chatOpenAI(env.OPENAI_API_KEY!, {...ask, model: OPENAI_MODEL, effort: t.effort, fast: t.fast, maxTokens: t.maxTokens, signal})));
};

export const viaRunningHub = (env: Env, task: LlmTask, ask: LlmAsk) => {
  const t: Task = TASKS[task];
  return billed(env, 'runninghub', task, false, timed(t.rhSec ?? t.sec, signal => chatText(env.RUNNINGHUB_API_KEY, {...ask, model: RH_MODEL, effort: t.effort, maxTokens: t.maxTokens, signal})));
};

export async function askLlm(env: Env, task: LlmTask, ask: LlmAsk): Promise<LlmReply> {
  if (!env.OPENAI_API_KEY) return viaRunningHub(env, task, ask);
  const t: Task = TASKS[task];
  const [main, backup, name] = MAIN === 'openai' || t.openaiFirst ? [viaOpenAI, viaRunningHub, 'RunningHub'] : [viaRunningHub, viaOpenAI, 'OpenAI'];
  try {
    return await main(env, task, ask);
  } catch (first) {
    // Moi loi deu doi duong, ke ca 400: cong RunningHub bao 400 khi model khong nhan tham so
    console.warn(`LLM lỗi khi làm "${task}" (${first instanceof Error ? first.message : first}), chuyển sang ${name}`);
    try {
      return await backup(env, task, ask);
    } catch (second) {
      // Mot trong hai duong chi loi tam thoi thi bao loi do, de noi goi cho roi thu lai
      throw !isTransientLlm(first) && isTransientLlm(second) ? second : first;
    }
  }
}
