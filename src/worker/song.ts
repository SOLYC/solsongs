import type {Env} from './pipeline';
import {outputsOf, type RhResult} from './runninghub';

/**
 * Suno phai tra mp3 (audioFormat: 'mp3'), nhung RunningHub co luc tra Opus trong .mp4.
 * Nghe thu, tai ve, karaoke va video deu can mp3 that: khac mp3 thi nho Modal doi (tools/modal/slides_app.py, /mp3).
 */

/** Doi dinh dang tam hong: bai van con ben RunningHub, thu lai sau. */
export class SongRetry extends Error {}

const CONVERT_TIMEOUT_MS = 60_000;

/**
 * 2 ban nhac cua mot task Suno, theo thu tu tra ve (khop voi thu tu anh bia).
 * Co task tra 1 ban .mp3 va 1 ban .mp4: ca hai deu la bai hat, khong duoc bo ban nao.
 */
export function songsOf(res: RhResult): {url: string}[] {
  const audios = outputsOf(res, 'audio');
  if (audios.length >= 2) return audios.slice(0, 2);
  return (res.results ?? []).flatMap(r => {
    const one = {...res, results: [r]};
    return [...outputsOf(one, 'audio'), ...outputsOf(one, 'video')].slice(0, 1);
  }).slice(0, 2);
}

/** Nhin noi dung, khong tin duoi file: the ID3 hoac khung MPEG layer III. */
export function isMp3(b: Uint8Array): boolean {
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return true;
  return b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && ((b[1] >> 1) & 3) === 1;
}

async function toMp3(env: Env, source: ArrayBuffer): Promise<ArrayBuffer> {
  if (!env.SLIDES_URL || !env.SVC_TOKEN) throw new Error('Suno trả file không phải mp3 và chưa cấu hình chỗ đổi định dạng');
  let r: Response;
  let out: ArrayBuffer;
  try {
    r = await fetch(`${env.SLIDES_URL.replace(/\/+$/, '')}/mp3`, {
      method: 'POST',
      headers: {'Content-Type': 'application/octet-stream', Authorization: `Bearer ${env.SVC_TOKEN}`},
      body: source,
      signal: AbortSignal.timeout(CONVERT_TIMEOUT_MS),
    });
    out = await r.arrayBuffer();
  } catch {
    throw new SongRetry('Đổi file nhạc sang mp3: Modal không trả lời');
  }
  // 422: file hong that, thu lai cung vay
  if (r.status === 422) throw new Error('Suno trả file nhạc hỏng, không đổi sang mp3 được');
  if (!r.ok) throw new SongRetry(`Đổi file nhạc sang mp3 lỗi ${r.status}`);
  if (!isMp3(new Uint8Array(out))) throw new SongRetry('Đổi file nhạc sang mp3 trả kết quả lạ');
  return out;
}

/** Tai mot ban nhac ve KV, luon la mp3. Tra noi dung de cat doan nghe thu. */
export async function putSong(env: Env, key: string, url: string): Promise<Uint8Array> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Tải file kết quả lỗi ${r.status}`);
  let buf = await r.arrayBuffer();
  if (!isMp3(new Uint8Array(buf))) buf = await toMp3(env, buf);
  await env.BLOBS.put(key, buf, {metadata: {contentType: 'audio/mpeg', size: buf.byteLength, at: Date.now()}});
  return new Uint8Array(buf);
}
