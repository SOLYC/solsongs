// Moc loi cho trang nghe va video lyric (v1.8): moc tung cau, chia ra moc tung chu.
// Co OPENAI_API_KEY thi do bang Whisper + can loi (align.ts), khong thi uoc luong theo do dai bai. Ket qua luu KV.
import type {LyricSection} from '../shared/catalog';
import type {LyricTiming} from '../shared/album';
import {alignLyrics, estimateLines, type LyricLine, type TimedLine} from './align';
import {transcribeWords} from './openai';
import type {Env} from './pipeline';

const TTL_SEC = 60 * 86400;

/** Chia thoi gian 1 cau cho tung chu theo do dai chu (chu dai hat lau hon mot chut). */
function words(l: TimedLine) {
  const ws = l.text.split(/\s+/).filter(Boolean);
  const weight = ws.map(w => 1 + w.length / 6);
  const total = weight.reduce((a, b) => a + b, 0) || 1;
  const sungEnd = l.start + (l.end - l.start) * 0.92;
  let t = l.start;
  return ws.map((w, i) => {
    const len = ((sungEnd - l.start) * weight[i]) / total;
    const r = {w, start: round(t), end: round(t + len)};
    t += len;
    return r;
  });
}

const round = (x: number) => Math.round(x * 100) / 100;

/**
 * Moc loi cua 1 ban nhac (`take` la so ban hoac 'acoustic'). `duration` do trinh duyet do tu file nhac.
 * Ban do bang Whisper duoc luu han; ban uoc luong luu theo do dai.
 */
export async function songTiming(env: Env, orderId: string, take: string, duration: number, sections: LyricSection[]): Promise<LyricTiming> {
  const measuredKey = `timing/${orderId}/${take}`;
  const cached = await env.BLOBS.get<LyricTiming>(measuredKey, 'json');
  if (cached) return cached;
  const estKey = `timing/${orderId}/${take}/est-${Math.round(duration)}`;
  if (!env.OPENAI_API_KEY) {
    const est = await env.BLOBS.get<LyricTiming>(estKey, 'json');
    if (est) return est;
  }

  const lines: LyricLine[] = sections.flatMap(s => s.lines.map(text => ({section: s.name, text, chorus: s.kind === 'chorus'})));
  let timed: TimedLine[] | null = null;
  if (env.OPENAI_API_KEY) {
    try {
      const {value, metadata} = await env.BLOBS.getWithMetadata<{contentType?: string}>(`audio/${orderId}/${take}`, 'arrayBuffer');
      if (value) {
        const ws = await transcribeWords(env.OPENAI_API_KEY, value, metadata?.contentType ?? 'audio/mpeg', lines.map(l => l.text).join('\n'));
        timed = alignLyrics(lines, ws, duration);
      }
    } catch {
      /* Whisper loi: dung moc uoc luong */
    }
  }
  const used = timed ?? estimateLines(lines, duration);
  const out: LyricTiming = {
    measured: !!timed,
    lines: used.map(l => ({section: l.section, text: l.text, start: round(l.start), end: round(l.end), words: words(l)})),
  };
  await env.BLOBS.put(timed ? measuredKey : estKey, JSON.stringify(out), {expirationTtl: TTL_SEC});
  return out;
}
