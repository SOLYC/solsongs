// Moc loi cho trang nghe va video lyric (v1.8): moc tung cau, chia ra moc tung chu.
// Moc do that tu lyricSync.ts (tach giong + Whisper), chua co thi uoc luong theo do dai bai. Ket qua luu KV.
import type {LyricSection} from '../shared/catalog';
import type {LyricTiming} from '../shared/album';
import {estimateLines, type LyricLine, type TimedLine} from './align';
import {canSync, datedLines, lyricSync, syncResult} from './lyricSync';
import type {Env} from './pipeline';

const TTL_SEC = 60 * 86400;

/** Moc tung chu: lay tu buoc do (align.ts) neu co, khong thi chia thoi gian cau theo do dai chu (chu dai hat lau hon mot chut). */
function words(l: TimedLine) {
  const ws = l.text.split(/\s+/).filter(Boolean);
  if (l.words?.length === ws.length) return ws.map((w, i) => ({w, start: round(l.words![i].start), end: round(l.words![i].end)}));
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

/** Loi bai thanh danh sach cau cho align.ts. */
export const linesOf = (sections: LyricSection[]): LyricLine[] =>
  sections.flatMap(s => s.lines.map(text => ({section: s.name, text, chorus: s.kind === 'chorus'})));

/** Bat dau do moc that cho 1 ban (tach giong + Whisper, xem lyricSync.ts) neu chua lam. Cron lo cac buoc sau. */
export async function kickSync(env: Env, orderId: string, take: string, sections: LyricSection[]) {
  if (!canSync(env) || (await syncResult(env, orderId, take))) return;
  await lyricSync(env, orderId, take, linesOf(sections));
}

/** Moc da do, luu han. v2: co moc tung chu; key cu (khong v2) la moc do kieu cu, khong doc nua. */
const measuredKey = (orderId: string, take: string) => `timing/${orderId}/${take}/v2`;
export const hasTiming = async (env: Env, orderId: string, take: string) => !!(await env.BLOBS.get(measuredKey(orderId, take), 'text'));

/**
 * Moc loi cua 1 ban nhac (`take` la so ban hoac 'acoustic'). `duration` do trinh duyet do tu file nhac.
 * Co moc do that (lyricSync) thi luu han; chua co thi tra moc uoc luong va nho `waitUntil` bat dau do.
 */
export async function songTiming(
  env: Env, orderId: string, take: string, duration: number, sections: LyricSection[], waitUntil: (p: Promise<unknown>) => void,
): Promise<LyricTiming> {
  const cached = await env.BLOBS.get<LyricTiming>(measuredKey(orderId, take), 'json');
  if (cached) return cached;

  const lines = linesOf(sections);
  const sync = canSync(env) ? await syncResult(env, orderId, take) : null;
  if (sync?.state === 'done' && sync.timed) {
    const out = toTiming(sync.timed, true);
    // Con la moc kieu cu (do lai hong) thi khong luu, de lan sau thu lai
    if (sync.timed.some(l => l.words)) await env.BLOBS.put(measuredKey(orderId, take), JSON.stringify(out), {expirationTtl: TTL_SEC});
    return out;
  }
  if (canSync(env) && !sync) waitUntil(kickSync(env, orderId, take, sections).catch(() => {}));
  // Dang do lai ban do kieu cu: tra tam moc cu, `measured: false` de trang hoi lai
  const old = await datedLines(env, orderId, take);
  if (old) return toTiming(old, false);

  const estKey = `timing/${orderId}/${take}/est-${Math.round(duration)}`;
  const est = await env.BLOBS.get<LyricTiming>(estKey, 'json');
  if (est) return est;
  const out = toTiming(estimateLines(lines, duration), false);
  await env.BLOBS.put(estKey, JSON.stringify(out), {expirationTtl: TTL_SEC});
  return out;
}

const toTiming = (used: TimedLine[], measured: boolean): LyricTiming => ({
  measured,
  lines: used.map(l => ({section: l.section, text: l.text, start: round(l.start), end: round(l.end), words: words(l)})),
});
