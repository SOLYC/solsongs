// API video anh ky niem (slideshow) phia trinh duyet + gia lap cho ?mock=1 (anh giu trong bo nho, "dung" 8 giay).
import {SLIDE_MAX, SLIDE_PHOTO_BYTES, SLIDE_PHOTO_PX, SLIDE_RENDERS, type SlideCfg, type SlideRatio, type SlideshowView, type SlideStyle,
  type SlideVideoView} from '../shared/slideshow';
import {MOCK, ownerTokenOf} from './api';

const errorOf = async (r: Response) => ((await r.json().catch(() => null)) as {error?: string} | null)?.error ?? `Lỗi ${r.status}`;
const headers = (id: string, extra: Record<string, string> = {}) => ({'X-Order-Token': ownerTokenOf(id), ...extra});

async function call(id: string, path: string, init: RequestInit = {}): Promise<SlideshowView> {
  const r = await fetch(`/api/orders/${id}/slides${path}`, {...init, headers: headers(id, (init.headers ?? {}) as Record<string, string>)});
  if (!r.ok) throw new Error(await errorOf(r));
  return r.json();
}

export async function getSlides(id: string): Promise<SlideshowView> {
  return MOCK ? mockGet(id) : call(id, '');
}

/** Thu nho anh tren may (canh dai 1920 px, JPEG 0,85), xoay theo EXIF va bo EXIF truoc khi tai len. */
export async function preparePhoto(file: File): Promise<{blob: Blob; w: number; h: number}> {
  let src: ImageBitmap | HTMLImageElement;
  try {
    src = await createImageBitmap(file, {imageOrientation: 'from-image'});
  } catch {
    src = await new Promise<HTMLImageElement>((ok, bad) => {
      const img = new Image();
      img.onload = () => ok(img);
      img.onerror = () => bad(new Error(/hei[cf]/i.test(file.type + file.name) ? 'Trình duyệt này chưa đọc được ảnh HEIC. Bạn đổi ảnh sang JPG rồi tải lại nhé.' : 'Không đọc được ảnh này.'));
      img.src = URL.createObjectURL(file);
    });
  }
  const w0 = 'naturalWidth' in src ? src.naturalWidth : src.width;
  const h0 = 'naturalHeight' in src ? src.naturalHeight : src.height;
  const k = Math.min(1, SLIDE_PHOTO_PX / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * k));
  const h = Math.max(1, Math.round(h0 * k));
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  cv.getContext('2d')!.drawImage(src, 0, 0, w, h);
  if ('close' in src) src.close();
  for (const q of [0.85, 0.75, 0.6]) {
    const blob = await new Promise<Blob | null>(ok => cv.toBlob(ok, 'image/jpeg', q));
    if (blob && blob.size <= SLIDE_PHOTO_BYTES) return {blob, w, h};
  }
  throw new Error('Ảnh quá lớn.');
}

export async function addSlidePhoto(id: string, p: {blob: Blob; w: number; h: number}): Promise<SlideshowView> {
  if (MOCK) return mockAdd(id, p);
  return call(id, `/photos?w=${p.w}&h=${p.h}`, {method: 'POST', headers: {'Content-Type': 'image/jpeg'}, body: p.blob});
}

export type CfgPatch = {photos?: {id: string; fx: number; fy: number}[]; style?: SlideStyle; lyrics?: boolean; onShare?: boolean};
export async function saveSlides(id: string, patch: CfgPatch): Promise<SlideshowView> {
  if (MOCK) return mockSave(id, patch);
  return call(id, '', {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(patch)});
}

export async function renderSlides(id: string, ratio: SlideRatio, dur: number, from?: SlideRatio): Promise<SlideshowView> {
  if (MOCK) return mockRender(id, ratio, from);
  return call(id, '/render', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({ratio, dur, from})});
}

/** Do dai file nhac (giay), de gui kem khi tao video. */
export const audioDuration = (url: string) =>
  new Promise<number>((ok, bad) => {
    const a = new Audio();
    a.preload = 'metadata';
    a.onloadedmetadata = () => ok(a.duration);
    a.onerror = () => bad(new Error('Không đọc được file nhạc.'));
    a.src = url;
  });

// ── Gia lap (?mock=1) ──────────────────────────────────────────────────────────────────────────────
type MockState = {cfg: SlideCfg; urls: Map<string, string>; version: number; rendered: number[]; onShare: boolean;
  videos: Partial<Record<SlideRatio, {at: number; version: number; count: number; failed?: boolean}>>};
const mocks = new Map<string, MockState>();
const MOCK_SAMPLE = ['/mock/cover1.jpg', '/home/canh-1.jpg', '/mock/mv/s1.jpg', '/home/canh-2.jpg', '/mock/mv/s2.jpg', '/mock/cover2.jpg'];
const ms = (id: string) => {
  let s = mocks.get(id);
  if (!s) {
    s = {cfg: {photos: [], style: 'gentle', lyrics: true}, urls: new Map(), version: 1, rendered: [], onShare: true, videos: {}};
    mocks.set(id, s);
  }
  return s;
};
const STEPS: [number, SlideVideoView['status']][] = [[1500, 'timing'], [3500, 'uploading'], [8000, 'rendering'], [9500, 'saving']];
function mockGet(id: string): SlideshowView {
  const s = ms(id);
  const videos: SlideshowView['videos'] = {};
  for (const [r, v] of Object.entries(s.videos) as [SlideRatio, NonNullable<MockState['videos'][SlideRatio]>][]) {
    const t = Date.now() - v.at;
    const status = STEPS.find(([until]) => t < until)?.[1] ?? 'ready';
    videos[r] = {ratio: r, status, version: v.version, url: status === 'ready' ? '/home/sample.mp4' : null, downloadUrl: status === 'ready' ? '/home/sample.mp4' : null,
      size: 41_800_000, duration: 192, photoCount: v.count, error: null, startedAt: v.at};
  }
  return {
    cfg: {...s.cfg, photos: s.cfg.photos.map(p => ({...p, url: s.urls.get(p.id)!}))},
    version: s.version, rendered: s.rendered, rendersLeft: SLIDE_RENDERS - s.rendered.length, onShare: s.onShare, videos,
    currentRendered: s.rendered.includes(s.version),
  };
}
async function mockAdd(id: string, p: {blob: Blob; w: number; h: number}) {
  const s = ms(id);
  if (s.cfg.photos.length >= SLIDE_MAX) throw new Error(`Tối đa ${SLIDE_MAX} ảnh.`);
  await new Promise(r => setTimeout(r, 250));
  const pid = Math.random().toString(36).slice(2, 14);
  s.urls.set(pid, URL.createObjectURL(p.blob));
  s.cfg.photos.push({id: pid, w: p.w, h: p.h, fx: 0.5, fy: 0.38});
  s.version++;
  return mockGet(id);
}
/** Gia lap: them san 6 anh mau de thu nhanh. */
export async function mockSamplePhotos(id: string) {
  for (const u of MOCK_SAMPLE) {
    const blob = await (await fetch(u)).blob();
    const bmp = await createImageBitmap(blob);
    await mockAdd(id, {blob, w: bmp.width, h: bmp.height});
  }
  return mockGet(id);
}
function mockSave(id: string, patch: CfgPatch) {
  const s = ms(id);
  const before = JSON.stringify(s.cfg);
  if (patch.photos) {
    const known = new Map(s.cfg.photos.map(p => [p.id, p]));
    s.cfg.photos = patch.photos.flatMap(x => (known.has(x.id) ? [{...known.get(x.id)!, fx: x.fx, fy: x.fy}] : []));
  }
  if (patch.style) s.cfg.style = patch.style;
  if (patch.lyrics !== undefined) s.cfg.lyrics = patch.lyrics;
  if (patch.onShare !== undefined) s.onShare = patch.onShare;
  if (JSON.stringify(s.cfg) !== before) s.version++;
  return mockGet(id);
}
function mockRender(id: string, ratio: SlideRatio, from?: SlideRatio) {
  const s = ms(id);
  const version = from ? (s.videos[from]?.version ?? s.version) : s.version;
  if (!s.rendered.includes(version)) {
    if (s.rendered.length >= SLIDE_RENDERS) throw new Error(`Bạn đã dùng hết ${SLIDE_RENDERS} lần tạo video.`);
    s.rendered.push(version);
  }
  s.videos[ratio] = {at: Date.now(), version, count: s.cfg.photos.length};
  return mockGet(id);
}
