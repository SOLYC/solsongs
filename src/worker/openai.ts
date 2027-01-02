// OpenAI Whisper (whisper-1): lay moc thoi gian tung tu cua ban thu. Chi whisper-1 tra duoc moc tung tu.
import type {TimedWord} from './align';
import {LlmError, type LlmUsage} from './runninghub';

const PROMPT_MAX_CHARS = 1000;

/** Nghe ban thu tieng Viet, dua loi bai lam goi y (giam bia chu rat nhieu). Gioi han file cua OpenAI la 25MB. */
export async function transcribeWords(apiKey: string, audio: ArrayBuffer, mime: string, lyricsHint: string): Promise<TimedWord[]> {
  const fd = new FormData();
  fd.set('file', new Blob([audio], {type: mime}), mime.includes('mp4') ? 'song.m4a' : mime.includes('wav') ? 'song.wav' : 'song.mp3');
  fd.set('model', 'whisper-1');
  fd.set('language', 'vi');
  fd.set('response_format', 'verbose_json');
  fd.append('timestamp_granularities[]', 'word');
  if (lyricsHint) fd.set('prompt', lyricsHint.slice(0, PROMPT_MAX_CHARS));
  const r = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: {Authorization: `Bearer ${apiKey}`},
    body: fd,
  });
  const data: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Whisper lỗi ${r.status}: ${data.error?.message ?? 'không rõ'}`);
  return (Array.isArray(data.words) ? data.words : []).map((w: any) => ({word: String(w.word), start: Number(w.start), end: Number(w.end)}));
}

const SPEECH_PROMPT = 'Khách hàng Việt Nam nói chuyện với trợ lý Solsong về bài hát tặng người thân, giá, đơn hàng, thanh toán, hoặc kể một kỷ niệm.';
const SPEECH_WORDS = ['Solsong', 'bolero', 'ballad', 'acoustic', 'karaoke', 'điệp khúc'];

/** Loi noi thanh chu (gpt-transcribe, khong co moc thoi gian). Im lang thi tra chu trong. `seconds`: so giay bi tinh tien. */
export async function transcribeSpeech(apiKey: string, audio: ArrayBuffer, mime: string, name: string): Promise<{text: string; seconds: number}> {
  const fd = new FormData();
  fd.set('file', new Blob([audio], {type: mime}), name);
  fd.set('model', 'gpt-transcribe');
  fd.append('languages[]', 'vi');
  fd.set('prompt', SPEECH_PROMPT);
  for (const k of SPEECH_WORDS) fd.append('keywords[]', k);
  const r = await fetch('https://api.openai.com/v1/audio/transcriptions', {method: 'POST', headers: {Authorization: `Bearer ${apiKey}`}, body: fd, signal: AbortSignal.timeout(25_000)});
  const data: any = await r.json().catch(() => ({}));
  if (!r.ok || typeof data.text !== 'string') throw new Error(`Nghe giọng nói lỗi ${r.status}: ${data.error?.message ?? 'không rõ'}`);
  return {text: data.text, seconds: Number(data.usage?.seconds) || 0};
}

/**
 * Goi LLM thang OpenAI. Chi goi qua llm.ts. `maxTokens` gom ca phan suy nghi; Sol khong nhan effort 'none'.
 */
export async function chatOpenAI(
  apiKey: string,
  o: {model: string; system: string; user: string; effort: string; fast?: boolean; maxTokens: number; imageUrl?: string; format?: object; signal?: AbortSignal},
): Promise<{text: string; usage: LlmUsage}> {
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    signal: o.signal,
    headers: {'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`},
    body: JSON.stringify({
      model: o.model,
      max_completion_tokens: o.maxTokens,
      reasoning_effort: o.effort,
      ...(o.fast && {service_tier: 'priority'}),
      ...(o.format && {response_format: o.format}),
      messages: [
        {role: 'system', content: o.system},
        {role: 'user', content: o.imageUrl ? [{type: 'text', text: o.user}, {type: 'image_url', image_url: {url: o.imageUrl}}] : o.user},
      ],
    }),
  });
  const data: any = await r.json().catch(e => {
    if (r.ok) throw new LlmError(`OpenAI đứt giữa chừng: ${e instanceof Error ? e.message : e}`, 0);
    return {};
  });
  // Kem ma loi: cau chu cua OpenAI hay doi, ma `insufficient_quota` thi khong
  if (!r.ok) throw new LlmError(`OpenAI ${r.status}${data.error?.type ? ` [${data.error.type}]` : ''}: ${data.error?.message ?? 'không rõ'}`, r.status);
  const c = data.choices?.[0];
  const text = String(c?.message?.content ?? '').trim();
  if (!text) throw new Error(c?.finish_reason === 'length' ? 'AI hết token trước khi trả lời' : 'AI không trả lời');
  return {text, usage: {input: Number(data.usage?.prompt_tokens) || 0, output: Number(data.usage?.completion_tokens) || 0, cached: Number(data.usage?.prompt_tokens_details?.cached_tokens) || 0}};
}
