// Viet loi: goi LLM qua RunningHub, RunningHub tam loi thi goi thang OpenAI.
import {chatOpenAI} from './openai';
import {chatText, LlmError, type LlmUsage} from './runninghub';
import type {Env} from './pipeline';

/** Model du phong tren OpenAI: cung model voi nguoi viet mac dinh (WRITERS.sol). */
export const LYRICS_FALLBACK_MODEL = 'gpt-6.2-sol';

/** Loi tam thoi (may chu loi 5xx, qua tai 429, dut giua chung, mat ket noi): thu lai sau, khong tinh luot viet. */
export function isTransientLlm(e: unknown): boolean {
  if (e instanceof LlmError) return e.status === 0 || e.status === 429 || e.status >= 500;
  return e instanceof TypeError;
}

export async function lyricsText(env: Env, o: {model: string; system: string; user: string}): Promise<{text: string; usage: LlmUsage}> {
  try {
    return await chatText(env.RUNNINGHUB_API_KEY, o);
  } catch (e) {
    if (!isTransientLlm(e) || !env.OPENAI_API_KEY) throw e;
    console.warn(`RunningHub LLM tạm lỗi (${e instanceof Error ? e.message : e}), viết lời qua OpenAI`);
    return chatOpenAI(env.OPENAI_API_KEY, {...o, model: LYRICS_FALLBACK_MODEL});
  }
}
