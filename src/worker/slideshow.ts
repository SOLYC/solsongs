// Video anh ky niem (slideshow, mua them 99k): khach tai toi da 30 anh, Modal dung MP4 chay theo bai hat
// (tools/modal/slides_app.py). Trang thai la JSON trong cot orders.slideshow; anh o KV slide/<order>/<pid>,
// MP4 chia phan 16 MB o KV slidemp4/<order>/<job>/<i>. Buoc day job chay trong GET /slides, va cron.
//
// Thu tu 1 lan dung: timing (cho do moc loi) -> uploading (day ke hoach, phu de, nhac, anh len Modal)
// -> rendering (Modal dung) -> saving (chep MP4 ve KV) -> ready | failed.
import {buildAss, planSegments, RATIO_SIZE, SLIDE_FPS, SLIDE_MAX, SLIDE_MIN, SLIDE_PHOTO_BYTES, SLIDE_RATIOS, SLIDE_RENDERS,
  SLIDE_UPLOADS_MAX, STYLE_INFO, type SlideCfg, type SlideRatio, type SlideshowView, type SlideStyle, type SlideVideoStatus,
  type SlideVideoView} from '../shared/slideshow';
import type {Answers} from '../shared/catalog';
import {sendGmailSmtp} from './gmailSmtp';
import {canSync, syncResult} from './lyricSync';
import {appOrigin, getRow, lyricsOf, sentTake, type Brief, type Env, type OrderRow} from './pipeline';
import {kickSync, songTiming} from './timing';

export const PART = 16 * 1024 * 1024;
/** Cho do moc loi toi da (sau do dung moc uoc luong). */
const TIMING_WAIT_MS = 8 * 60_000;
/** Ca lan dung (tu luc bam toi luc chep xong) qua thoi gian nay thi bao loi. */
const RENDER_TIMEOUT_MS = 25 * 60_000;
const LOCK_MS = 50_000;
/** Moi buoc day toi da chung nay thoi gian (worker con phai tra loi request). */
const STEP_BUDGET_MS = 20_000;
const MODAL_TIMEOUT_MS = 30_000;
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

type Video = {
  ratio: SlideRatio;
  status: SlideVideoStatus;
  version: number;
  cfg: SlideCfg;
  take: string;
  dur: number;
  startedAt: number;
  jobId: string;
  uploaded: number;
  tries: number;
  callId?: string;
  size?: number;
  parts?: number;
  saved?: number;
  /** Loi noi bo (khong hien cho khach). */
  error?: string;
  /** File da xong gan nhat cua khung nay (giu khi dang dung lai). */
  file?: {jobId: string; size: number; parts: number; dur: number; photoCount: number; version: number};
};
export type SlideState = {
  cfg: SlideCfg;
  version: number;
  uploads: number;
  onShare: boolean;
  rendered: number[];
  videos: Partial<Record<SlideRatio, Video>>;
  emailed?: number[];
};

export class SlideError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 409 | 503 = 400) {
    super(message);
  }
}

export const slidesConfigured = (env: Env) => !!(env.SLIDES_URL && env.SVC_TOKEN);
const photoKey = (order: string, pid: string) => `slide/${order}/${pid}`;
const partKey = (order: string, job: string, i: number) => `slidemp4/${order}/${job}/${i}`;
const rid = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => (b % 36).toString(36)).join('');
const ACTIVE: SlideVideoStatus[] = ['timing', 'uploading', 'rendering', 'saving'];

/** Kieu goi y theo the loai bai: nhac nhanh thi Soi dong, con lai Diu dang. */
function suggestedStyle(row: OrderRow): SlideStyle {
  try {
    const a = JSON.parse(row.answers) as Answers;
    const g = String(a.studio?.style ?? a.genre ?? '');
    return ['pop', 'edm', 'rap', 'rock', 'kids'].includes(g) ? 'lively' : 'gentle';
  } catch {
    return 'gentle';
  }
}

export function readState(row: OrderRow): SlideState {
  if (row.slideshow) {
    try {
      return JSON.parse(row.slideshow) as SlideState;
    } catch {
      /* hong thi lam lai tu dau */
    }
  }
  return {cfg: {photos: [], style: suggestedStyle(row), lyrics: true}, version: 1, uploads: 0, onShare: true, rendered: [], videos: {}};
}

const saveState = (env: Env, id: string, s: SlideState) =>
  env.DB.prepare('UPDATE orders SET slideshow = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(s), Date.now(), id).run();

const sameCfg = (a: SlideCfg, b: SlideCfg) => JSON.stringify(a) === JSON.stringify(b);

/** Luu 1 anh khach tai len (trinh duyet da thu nho, xoay theo EXIF va bo EXIF). */
export async function addPhoto(env: Env, row: OrderRow, bytes: ArrayBuffer, type: string, w: number, h: number) {
  const s = readState(row);
  if (s.cfg.photos.length >= SLIDE_MAX) throw new SlideError(`Tối đa ${SLIDE_MAX} ảnh.`, 409);
  if (s.uploads >= SLIDE_UPLOADS_MAX) throw new SlideError('Bạn đã tải lên quá nhiều ảnh cho bài này.', 409);
  if (!PHOTO_TYPES.has(type)) throw new SlideError('Chỉ nhận ảnh JPG, PNG hoặc WebP.');
  if (!bytes.byteLength || bytes.byteLength > SLIDE_PHOTO_BYTES) throw new SlideError('Ảnh quá lớn.');
  if (!(w >= 64 && h >= 64 && w <= 4096 && h <= 4096)) throw new SlideError('Kích thước ảnh không hợp lệ.');
  const pid = rid(12);
  await env.BLOBS.put(photoKey(row.id, pid), bytes, {metadata: {contentType: type}});
  // Doc lai truoc khi ghi: 2 anh tai cung luc khong lam mat nhau
  const fresh = readState((await getRow(env, row.id)) ?? row);
  if (fresh.cfg.photos.length >= SLIDE_MAX) throw new SlideError(`Tối đa ${SLIDE_MAX} ảnh.`, 409);
  fresh.cfg.photos.push({id: pid, w: Math.round(w), h: Math.round(h), fx: 0.5, fy: 0.38});
  fresh.uploads++;
  fresh.version++;
  await saveState(env, row.id, fresh);
  return fresh;
}

/** Khach sap xep / bo anh / chon diem chinh / doi kieu / bat tat loi. Doi gi thi thanh phien ban moi. */
export async function updateCfg(env: Env, row: OrderRow, body: {photos?: unknown; style?: unknown; lyrics?: unknown; onShare?: unknown}) {
  const s = readState(row);
  const next: SlideCfg = {...s.cfg};
  if (Array.isArray(body.photos)) {
    const known = new Map(s.cfg.photos.map(p => [p.id, p]));
    const seen = new Set<string>();
    next.photos = body.photos.flatMap(x => {
      const o = x as {id?: unknown; fx?: unknown; fy?: unknown};
      const p = typeof o.id === 'string' ? known.get(o.id) : undefined;
      if (!p || seen.has(p.id)) return [];
      seen.add(p.id);
      const f = (v: unknown, d: number) => (typeof v === 'number' && v >= 0 && v <= 1 ? Math.round(v * 1000) / 1000 : d);
      return [{...p, fx: f(o.fx, p.fx), fy: f(o.fy, p.fy)}];
    });
  }
  if (typeof body.style === 'string' && body.style in STYLE_INFO) next.style = body.style as SlideStyle;
  if (typeof body.lyrics === 'boolean') next.lyrics = body.lyrics;
  if (!sameCfg(next, s.cfg)) {
    s.cfg = next;
    s.version++;
  }
  if (typeof body.onShare === 'boolean') s.onShare = body.onShare;
  await saveState(env, row.id, s);
  return s;
}

/**
 * Bat dau dung 1 khung. `from`: lam khung nay tu dung bo anh cua video khung kia (khong tinh lan).
 * Phien ban anh moi tinh 1 lan (toi da SLIDE_RENDERS); lam lai sau loi hoac khung thu 2 cua cung phien ban khong tinh.
 */
export async function startRender(env: Env, row: OrderRow, ratio: SlideRatio, dur: number, from?: SlideRatio) {
  if (!slidesConfigured(env)) throw new SlideError('Tính năng đang bảo trì, bạn thử lại sau nhé.', 503);
  if (!SLIDE_RATIOS.includes(ratio)) throw new SlideError('Khung hình không hợp lệ.');
  if (!(dur > 10 && dur < 900)) throw new SlideError('Độ dài bài không hợp lệ.');
  const s = readState(row);
  if (SLIDE_RATIOS.some(r => ACTIVE.includes(s.videos[r]?.status as SlideVideoStatus))) throw new SlideError('Video đang được dựng, chờ xong rồi tạo tiếp nhé.', 409);
  let cfg = s.cfg;
  let version = s.version;
  if (from) {
    const src = s.videos[from];
    if (!src?.file) throw new SlideError('Chưa có video để làm khung khác.', 409);
    ({cfg, version} = src);
  }
  if (cfg.photos.length < SLIDE_MIN) throw new SlideError(`Cần ít nhất ${SLIDE_MIN} ảnh.`);
  if (!s.rendered.includes(version)) {
    if (s.rendered.length >= SLIDE_RENDERS) throw new SlideError(`Bạn đã dùng hết ${SLIDE_RENDERS} lần tạo video.`, 409);
    s.rendered.push(version);
  }
  const take = sentTake(row);
  const prev = s.videos[ratio];
  s.videos[ratio] = {ratio, status: 'timing', version, cfg, take, dur, startedAt: Date.now(), jobId: rid(20), uploaded: 0, tries: 0, file: prev?.file};
  await saveState(env, row.id, s);
  // Do moc loi neu chua co (video can moc tung chu)
  if (cfg.lyrics) await kickSync(env, row.id, take, lyricsOf(row, take)).catch(() => {});
  return s;
}

// ── Day job ───────────────────────────────────────────────────────────────────────────────────────

async function modal(env: Env, path: string, init: RequestInit = {}) {
  return fetch(`${env.SLIDES_URL!.replace(/\/+$/, '')}${path}`, {
    ...init,
    headers: {...(init.headers ?? {}), Authorization: `Bearer ${env.SVC_TOKEN}`},
    signal: AbortSignal.timeout(MODAL_TIMEOUT_MS),
  });
}

/** Cac file day len Modal cho 1 video, theo thu tu. */
async function jobFiles(env: Env, row: OrderRow, v: Video): Promise<{name: string; body: () => Promise<ArrayBuffer | string>}[]> {
  const brief = JSON.parse(row.brief) as Brief;
  const [W, H] = RATIO_SIZE[ratioOf(v)];
  const timing = await songTiming(env, row.id, v.take, v.dur, lyricsOf(row, v.take), () => {});
  const segments = planSegments(v.cfg.photos.length, timing.lines.map(l => l.start), v.dur);
  const title = row.title ?? (brief.name ? `Bài hát cho ${brief.name}` : 'Bài hát của bạn');
  const forLine = brief.name ? `Dành tặng ${brief.name}${brief.sender ? ` · từ ${brief.sender}` : ''}` : '';
  const plan = {
    W, H, fps: SLIDE_FPS, dur: v.dur, style: v.cfg.style, segments, audio: 'audio.mp3', ass: 'subs.ass',
    photos: v.cfg.photos.map((p, i) => ({file: `p${i}.jpg`, w: p.w, h: p.h, fx: p.fx, fy: p.fy})),
  };
  return [
    {name: 'plan.json', body: async () => JSON.stringify(plan)},
    {name: 'subs.ass', body: async () => buildAss({ratio: ratioOf(v), title, forLine, timing, lyrics: v.cfg.lyrics, dur: v.dur})},
    {name: 'audio.mp3', body: async () => (await env.BLOBS.get(`audio/${row.id}/${v.take}`, 'arrayBuffer')) ?? fail('Không có file nhạc')},
    ...v.cfg.photos.map((p, i) => ({
      name: `p${i}.jpg`,
      body: async () => (await env.BLOBS.get(photoKey(row.id, p.id), 'arrayBuffer')) ?? fail('Thiếu ảnh'),
    })),
  ];
}
const fail = (m: string): never => {
  throw new Error(m);
};
const ratioOf = (v: Video) => v.ratio;

/** Tien 1 buoc cho video dang dung cua don (co khoa de request va cron khong chay trung). */
export async function advanceSlides(env: Env, id: string) {
  const now = Date.now();
  const lock = await env.DB.prepare('UPDATE orders SET slides_busy = ? WHERE id = ? AND (slides_busy IS NULL OR slides_busy < ?)').bind(now + LOCK_MS, id, now).run();
  if (lock.meta.changes !== 1) return;
  try {
    const row = await getRow(env, id);
    if (!row) return;
    const s = readState(row);
    const ratio = SLIDE_RATIOS.find(r => ACTIVE.includes(s.videos[r]?.status as SlideVideoStatus));
    if (!ratio) return;
    const v = s.videos[ratio]!;
    const t0 = Date.now();
    try {
      await step(env, row, s, v, t0);
    } catch (e) {
      v.error = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      v.status = 'failed';
    }
    if (ACTIVE.includes(v.status) && Date.now() - v.startedAt > RENDER_TIMEOUT_MS) {
      v.status = 'failed';
      v.error = v.error ?? 'Quá thời gian';
    }
    // Ghi lai tren ban moi nhat: khach co the vua sua anh / bat tat trang nghe trong luc dung
    const latest = readState((await getRow(env, id)) ?? row);
    latest.videos[ratio] = v;
    await saveState(env, id, latest);
    if (v.status === 'ready') await emailReady(env, row, latest, ratio).catch(() => {});
  } finally {
    await env.DB.prepare('UPDATE orders SET slides_busy = NULL WHERE id = ?').bind(id).run();
  }
}

async function step(env: Env, row: OrderRow, s: SlideState, v: Video, t0: number) {
  if (v.status === 'timing') {
    // Da co moc do that (luu tu truoc) thi khoi cho
    if (v.cfg.lyrics && canSync(env) && !(await env.BLOBS.get(`timing/${row.id}/${v.take}`, 'text'))) {
      const sync = await syncResult(env, row.id, v.take);
      if ((!sync || sync.state === 'running') && Date.now() - v.startedAt < TIMING_WAIT_MS) return;
    }
    v.status = 'uploading';
  }
  if (v.status === 'uploading') {
    const files = await jobFiles(env, row, v);
    while (v.uploaded < files.length && Date.now() - t0 < STEP_BUDGET_MS) {
      const f = files[v.uploaded];
      const r = await modal(env, `/job/${v.jobId}/file/${f.name}`, {method: 'PUT', body: await f.body()});
      if (!r.ok) throw new Error(`Tải ${f.name} lên máy dựng lỗi ${r.status}`);
      v.uploaded++;
    }
    if (v.uploaded < files.length) return;
    v.callId = await submit(env, v.jobId);
    v.status = 'rendering';
    return;
  }
  if (v.status === 'rendering') {
    const r = await modal(env, `/job/${v.jobId}/result?call=${encodeURIComponent(v.callId!)}`);
    if (r.status === 202) return;
    const data = (await r.json().catch(() => ({}))) as {status?: string; size?: number; parts?: number; error?: string};
    if (r.status === 200 && data.status === 'done' && data.size && data.parts) {
      Object.assign(v, {status: 'saving', size: data.size, parts: data.parts, saved: 0});
    } else if (v.tries < 1) {
      // Loi lan dau: dung lai 1 lan (file van con tren Modal)
      v.tries++;
      v.error = String(data.error ?? r.status).slice(0, 300);
      v.callId = await submit(env, v.jobId);
      return;
    } else {
      throw new Error(`Dựng lỗi: ${String(data.error ?? r.status).slice(0, 300)}`);
    }
  }
  if (v.status === 'saving') {
    while ((v.saved ?? 0) < v.parts! && Date.now() - t0 < STEP_BUDGET_MS) {
      const i = v.saved ?? 0;
      const r = await modal(env, `/job/${v.jobId}/out/${i}`);
      if (!r.ok) throw new Error(`Chép video lỗi ${r.status}`);
      await env.BLOBS.put(partKey(row.id, v.jobId, i), await r.arrayBuffer(), {metadata: {contentType: 'video/mp4'}});
      v.saved = i + 1;
    }
    if (v.saved! < v.parts!) return;
    const old = v.file;
    v.file = {jobId: v.jobId, size: v.size!, parts: v.parts!, dur: v.dur, photoCount: v.cfg.photos.length, version: v.version};
    v.status = 'ready';
    v.error = undefined;
    if (old && old.jobId !== v.jobId) for (let i = 0; i < old.parts; i++) await env.BLOBS.delete(partKey(row.id, old.jobId, i));
    await modal(env, `/job/${v.jobId}`, {method: 'DELETE'}).catch(() => {});
  }
}

async function submit(env: Env, job: string) {
  const r = await modal(env, `/job/${job}/render`, {method: 'POST'});
  const data = (await r.json().catch(() => ({}))) as {callId?: string; detail?: string};
  if (!r.ok || !data.callId) throw new Error(`Gửi dựng lỗi: ${data.detail ?? r.status}`);
  return data.callId;
}

/** Cron: day cac video dang dung (khach da dong tab). */
export async function sweepSlides(env: Env) {
  if (!slidesConfigured(env)) return;
  const {results} = await env.DB.prepare(
    `SELECT id FROM orders WHERE slideshow IS NOT NULL AND (slideshow LIKE '%"status":"timing"%' OR slideshow LIKE '%"status":"uploading"%'
       OR slideshow LIKE '%"status":"rendering"%' OR slideshow LIKE '%"status":"saving"%') AND (slides_busy IS NULL OR slides_busy < ?) LIMIT 5`,
  )
    .bind(Date.now())
    .all<{id: string}>();
  for (const r of results) await advanceSlides(env, r.id).catch(() => {});
}

// ── Xem, tai ──────────────────────────────────────────────────────────────────────────────────────

export type Signer = (path: string, key: string) => Promise<string>;

export async function slidesView(row: OrderRow, sign: Signer): Promise<SlideshowView> {
  const s = readState(row);
  const photos = await Promise.all(s.cfg.photos.map(async p => ({...p, url: await sign(`/api/slides/${row.id}/photo/${p.id}`, photoKey(row.id, p.id))})));
  const videos: Partial<Record<SlideRatio, SlideVideoView>> = {};
  for (const r of SLIDE_RATIOS) {
    const v = s.videos[r];
    if (!v) continue;
    const path = `/api/slides/${row.id}/video/${r.replace(':', 'x')}`;
    const key = `slidemp4/${row.id}/${r}`;
    videos[r] = {
      ratio: r,
      status: v.status,
      version: v.file?.version ?? v.version,
      url: v.file ? await sign(path, key) : null,
      downloadUrl: v.file ? `${await sign(path, key)}&dl=1` : null,
      size: v.file?.size ?? null,
      duration: v.file?.dur ?? null,
      photoCount: v.file?.photoCount ?? v.cfg.photos.length,
      error: v.status === 'failed' ? 'Chưa dựng được video lần này. Bấm thử lại, không tính lượt.' : null,
      startedAt: v.startedAt,
    };
  }
  return {
    cfg: {...s.cfg, photos},
    version: s.version,
    rendered: s.rendered,
    rendersLeft: Math.max(0, SLIDE_RENDERS - s.rendered.length),
    onShare: s.onShare,
    videos,
    currentRendered: s.rendered.includes(s.version),
  };
}

export async function photoResponse(env: Env, order: string, pid: string) {
  if (!/^[a-z0-9]{12}$/.test(pid)) return null;
  const {value, metadata} = await env.BLOBS.getWithMetadata<{contentType?: string}>(photoKey(order, pid), 'arrayBuffer');
  if (!value) return null;
  return new Response(value, {headers: {'Content-Type': metadata?.contentType ?? 'image/jpeg', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff'}});
}

/** Video cho nguoi nhan: khung doc neu co, khong thi khung ngang; chi khi chu bai bat "Hien tren trang nguoi nhan". */
export function sharedRatio(row: OrderRow): SlideRatio | null {
  const s = readState(row);
  if (!s.onShare) return null;
  return SLIDE_RATIOS.find(r => s.videos[r]?.file) ?? null;
}

/** MP4 ghep tu cac phan trong KV, ho tro Range (Safari can 206 de phat <video>). Moi lan tra toi da 1 phan. */
export async function videoResponse(env: Env, row: OrderRow, ratio: SlideRatio, range: string | undefined, download: boolean) {
  const f = readState(row).videos[ratio]?.file;
  if (!f) return null;
  return partsResponse(env, i => partKey(row.id, f.jobId, i), f, videoName(row.title, `video ${ratio === '9:16' ? 'dọc' : 'ngang'}`, f.jobId), range, download);
}

/** Doc byte start..end (ca hai dau) cua file chia phan, dua ra dan, khong giu ca phan trong bo nho. */
async function pumpParts(env: Env, key: (i: number) => string, start: number, end: number, out: WritableStream<Uint8Array>) {
  const w = out.getWriter();
  try {
    for (let i = Math.floor(start / PART); i * PART <= end; i++) {
      const part = await env.BLOBS.get(key(i), 'stream');
      if (!part) throw new Error('thiếu phần video');
      const r = part.getReader();
      let at = i * PART;
      for (;;) {
        const {done, value} = await r.read();
        if (done) break;
        const from = Math.max(0, start - at);
        const to = Math.min(value.byteLength, end + 1 - at);
        if (to > from) await w.write(value.subarray(from, to));
        at += value.byteLength;
        if (at > end) {
          await r.cancel().catch(() => {});
          break;
        }
      }
    }
    await w.close();
  } catch (e) {
    await w.abort(e).catch(() => {});
  }
}

/** Ten file tai ve: ten bai, loai video va ma ban dung, de hai video khong trung ten. */
export const videoName = (title: string | null, kind: string, jobId: string) => `${(title ?? 'Solsong').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Solsong'} - ${kind} - ${jobId.slice(0, 6)}.mp4`;

/** Tra 1 file MP4 luu thanh cac phan PART byte trong KV. */
export async function partsResponse(env: Env, key: (i: number) => string, f: {size: number; parts: number}, name: string, range: string | undefined, download: boolean) {
  const ascii = name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^\x20-\x7e]/g, '');
  const headers: Record<string, string> = {
    'Content-Type': 'video/mp4',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=600',
    // Ca luc phat cung ghi ten: tai tu menu cua trinh phat thi trinh duyet lay ten nay, khong thi thanh "video.mp4"
    'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
  };
  const m = range?.match(/bytes=(\d*)-(\d*)/);
  if (m && !download) {
    // Tra du khoang duoc xin: trinh phat cua iPhone bao loi neu nhan it hon
    const start = m[1] ? Number(m[1]) : Math.max(0, f.size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), f.size - 1) : f.size - 1;
    if (start >= f.size || start > end) return new Response(null, {status: 416, headers: {'Content-Range': `bytes */${f.size}`}});
    const {readable, writable} = new FixedLengthStream(end - start + 1);
    void pumpParts(env, key, start, end, writable);
    return new Response(readable, {status: 206, headers: {...headers, 'Content-Range': `bytes ${start}-${end}/${f.size}`, 'Content-Length': String(end - start + 1)}});
  }
  const {readable, writable} = new FixedLengthStream(f.size);
  void pumpParts(env, key, 0, f.size - 1, writable);
  return new Response(readable, {headers: {...headers, 'Content-Length': String(f.size)}});
}

// ── Email bao xong ────────────────────────────────────────────────────────────────────────────────

async function emailReady(env: Env, row: OrderRow, s: SlideState, ratio: SlideRatio) {
  const v = s.videos[ratio];
  const user = env.SMTP_GMAIL_USER?.trim();
  const password = env.SMTP_GMAIL_APP_PASSWORD;
  if (!v || !row.owner_email || !user || !password || (s.emailed ?? []).includes(v.version)) return;
  // Moi phien ban anh chi bao 1 lan (khung thu 2 khong gui lai)
  const fresh = readState((await getRow(env, row.id)) ?? row);
  fresh.emailed = [...(fresh.emailed ?? []), v.version];
  await saveState(env, row.id, fresh);
  const title = row.title ?? 'Bài hát của bạn';
  await sendVideoReady(env, row, {
    kicker: 'VIDEO ẢNH KỶ NIỆM', name: 'Video ảnh kỷ niệm', subject: `🎬 Video ảnh cho "${title}" đã xong`,
    body: `${v.cfg.photos.length} ảnh của bạn đã chạy theo bài hát, lời hiện đúng lúc hát. Mở trang bài hát để xem, tải MP4 và gửi cho người thân.`,
  });
}

/** Email bao 1 video cua bai da xong (video anh, video ban hat). Thieu SMTP hoac don khong co email thi bo qua. */
export async function sendVideoReady(env: Env, row: OrderRow, m: {kicker: string; name: string; subject: string; body: string; /** Tieu de va nut khi khong phai tin bao video xong. */ head?: string; button?: string}) {
  const user = env.SMTP_GMAIL_USER?.trim();
  const password = env.SMTP_GMAIL_APP_PASSWORD;
  if (!row.owner_email || !user || !password) return;
  const title = row.title ?? 'Bài hát của bạn';
  const url = `${appOrigin(env)}/?order=${row.id}`;
  const esc = (x: string) => x.replace(/[&<>"]/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[ch]!);
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"></head><body style="margin:0;background:#f3ede3;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fbf6ee;border-radius:20px">
<tr><td style="padding:28px 28px 8px;font:700 12px Arial;letter-spacing:2px;color:#d4682a">${m.kicker}</td></tr>
<tr><td style="padding:0 28px;font:700 24px 'Times New Roman',serif;color:#1d2a44">${m.head ? esc(m.head) : `Video cho “${esc(title)}” đã xong 🎬`}</td></tr>
<tr><td style="padding:12px 28px 4px;font:15px/1.6 Arial;color:#33405a">${esc(m.body)}</td></tr>
<tr><td style="padding:18px 28px 28px"><a href="${url}" style="display:inline-block;background:#d4682a;color:#ffffff;text-decoration:none;font:700 15px Arial;padding:13px 24px;border-radius:999px">${m.button ?? 'Xem video'}</a></td></tr>
</table></td></tr></table></body></html>`;
  const text = m.head ? `${m.head}\n${m.body}\n${url}\n\nSolsong` : `${m.name} cho "${title}" đã xong.\nXem và tải video: ${url}\n\nSolsong`;
  await sendGmailSmtp({user, password, recipient: row.owner_email, fromName: 'Solsong', subject: m.subject, text, html});
}
