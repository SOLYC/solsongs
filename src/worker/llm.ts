// Moi viec can LLM deu goi qua day (askLlm). Mot model duy nhat: GPT-6.2 Sol.
// Duong chinh goi thang OpenAI; hong thi sang RunningHub, van cung model. Do dac va ly do: docs/research/llm-sol.md
import {chatOpenAI} from './openai';
import {chatText, LlmError, type LlmUsage} from './runninghub';
import type {Env} from './pipeline';

const OPENAI_MODEL = 'gpt-6.2-sol';
const RH_MODEL = 'openai/gpt-6.2-sol';

/**
 * effort: muc suy nghi. fast: che do nhanh cua OpenAI (gia gap doi). sec: qua chung nay giay thi bo, doi duong.
 * maxTokens tinh ca phan suy nghi.
 */
type Task = {effort: 'low' | 'medium'; fast?: boolean; sec: number; maxTokens: number};
const TASKS = {
  /** Viet va sua loi: medium it loi va loi hay hon han low; che do nhanh de khach khong cho gap doi. */
  write: {effort: 'medium', fast: true, sec: 75, maxTokens: 10_000},
  analyze: {effort: 'low', sec: 20, maxTokens: 6000},
  direct: {effort: 'low', sec: 20, maxTokens: 6000},
  /** Soat anh chan dung. */
  vision: {effort: 'low', sec: 25, maxTokens: 4500},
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

export const viaOpenAI = (env: Env, task: LlmTask, ask: LlmAsk) => {
  const t: Task = TASKS[task];
  return timed(t.sec, signal => chatOpenAI(env.OPENAI_API_KEY!, {...ask, model: OPENAI_MODEL, effort: t.effort, fast: t.fast, maxTokens: t.maxTokens, signal}));
};

export const viaRunningHub = (env: Env, task: LlmTask, ask: LlmAsk) => {
  const t: Task = TASKS[task];
  return timed(t.sec, signal => chatText(env.RUNNINGHUB_API_KEY, {...ask, model: RH_MODEL, effort: t.effort, maxTokens: t.maxTokens, signal}));
};

export async function askLlm(env: Env, task: LlmTask, ask: LlmAsk): Promise<LlmReply> {
  if (!env.OPENAI_API_KEY) return viaRunningHub(env, task, ask);
  try {
    return await viaOpenAI(env, task, ask);
  } catch (first) {
    // 400: noi dung hoac tham so bi tu choi, doi duong cung vay
    if (first instanceof LlmError && first.status === 400) throw first;
    console.warn(`OpenAI lỗi khi làm "${task}" (${first instanceof Error ? first.message : first}), chuyển sang RunningHub`);
    try {
      return await viaRunningHub(env, task, ask);
    } catch (second) {
      // Mot trong hai duong chi loi tam thoi thi bao loi do, de noi goi cho roi thu lai
      throw !isTransientLlm(first) && isTransientLlm(second) ? second : first;
    }
  }
}
