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

/**
 * Viet loi goi thang OpenAI (du phong khi proxy LLM cua RunningHub tam loi).
 * Model nay khong nhan reasoning_effort 'none': dung 'low', va de du token cho phan suy nghi.
 */
export async function chatOpenAI(
  apiKey: string,
  o: {model: string; system: string; user: string; maxTokens?: number; imageUrl?: string},
): Promise<{text: string; usage: LlmUsage}> {
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`},
    body: JSON.stringify({
      model: o.model,
      max_completion_tokens: (o.maxTokens ?? 6000) + 4000,
      reasoning_effort: 'low',
      messages: [
        {role: 'system', content: o.system},
        {role: 'user', content: o.imageUrl ? [{type: 'text', text: o.user}, {type: 'image_url', image_url: {url: o.imageUrl}}] : o.user},
      ],
    }),
  });
  const data: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new LlmError(`OpenAI ${r.status}: ${data.error?.message ?? 'không rõ'}`, r.status);
  const c = data.choices?.[0];
  const text = String(c?.message?.content ?? '').trim();
  if (!text) throw new Error(c?.finish_reason === 'length' ? 'AI hết token trước khi trả lời' : 'AI không trả lời');
  return {text, usage: {input: Number(data.usage?.prompt_tokens) || 0, output: Number(data.usage?.completion_tokens) || 0}};
}
