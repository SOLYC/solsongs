// Video anh ky niem (slideshow): kieu du lieu, chia canh theo cau hat, chuyen dong Ken Burns va phu de ASS.
// Dung chung cho xem truoc tren trinh duyet (src/web/slidePaint.ts) va ban render tren Modal (tools/modal/slides_app.py
// chep lai dung cac cong thuc frameAt/coverWindow ben duoi, sua mot ben thi sua ca ben kia).
import type {LyricTiming} from './album';
import {assLogo, LOGO_LAYOUT} from './brandLogo';

export const SLIDE_MIN = 5;
export const SLIDE_MAX = 30;
/** So lan tao video moi bai (sua anh roi tao lai tinh 1 lan; them khung kia tu cung bo anh khong tinh). */
export const SLIDE_RENDERS = 3;
/** Tong so anh da tai len moi bai (gom anh da bo), chan lam dung. */
export const SLIDE_UPLOADS_MAX = 120;
/** Anh sau khi trinh duyet thu nho: canh dai toi da, dung luong toi da. */
export const SLIDE_PHOTO_PX = 1920;
export const SLIDE_PHOTO_BYTES = 4 * 1024 * 1024;

export type SlideStyle = 'gentle' | 'lively' | 'polaroid';
export type SlideRatio = '9:16' | '16:9';
export const SLIDE_RATIOS: SlideRatio[] = ['9:16', '16:9'];
export const RATIO_SIZE: Record<SlideRatio, [number, number]> = {'9:16': [720, 1280], '16:9': [1280, 720]};
export const SLIDE_FPS = 30;

export const STYLE_INFO: Record<SlideStyle, {label: string; desc: string; fade: number; zoom: number}> = {
  gentle: {label: 'Dịu dàng', desc: 'Ảnh mờ dần sang nhau, phóng chậm', fade: 0.8, zoom: 0.1},
  lively: {label: 'Sôi động', desc: 'Đổi ảnh dứt khoát đúng lúc vào câu', fade: 0, zoom: 0.18},
  polaroid: {label: 'Polaroid', desc: 'Ảnh trong khung polaroid như album', fade: 0.6, zoom: 0.06},
};

/** 1 anh trong video: kich thuoc anh da thu nho, diem chinh (0..1) de phong toi va giu khi cat khung. */
export type SlidePhoto = {id: string; w: number; h: number; fx: number; fy: number};
/** Nhung gi khach chinh: thu tu anh, kieu, bat/tat loi. */
export type SlideCfg = {photos: SlidePhoto[]; style: SlideStyle; lyrics: boolean};

export type SlideVideoStatus = 'timing' | 'uploading' | 'rendering' | 'saving' | 'ready' | 'failed';
export type SlideVideoView = {
  ratio: SlideRatio;
  status: SlideVideoStatus;
  /** Video lam tu phien ban anh nao (so sanh voi SlideshowView.version de biet video cu). */
  version: number;
  /** File da xong (co the la ban truoc khi dang lam lai). */
  url: string | null;
  downloadUrl: string | null;
  size: number | null;
  duration: number | null;
  photoCount: number;
  error: string | null;
  startedAt: number;
};
export type SlideshowView = {
  cfg: Omit<SlideCfg, 'photos'> & {photos: (SlidePhoto & {url: string})[]};
  version: number;
  /** Cac phien ban da tao video (moi phien ban tinh 1 lan). */
  rendered: number[];
  rendersLeft: number;
  onShare: boolean;
  videos: Partial<Record<SlideRatio, SlideVideoView>>;
  /** Phien ban hien tai da tao (tao khung kia khong tinh lan). */
  currentRendered: boolean;
};

/** Doan hien 1 anh: tu start toi end (giay). */
export type Segment = {photo: number; start: number; end: number};

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/**
 * Chia bai thanh n doan, moi anh 1 doan theo thu tu. Diem doi anh bam vao dau cau hat (moc da do), gan nhat voi
 * moc chia deu dur/n; cach nhau toi thieu MIN_GAP giay. Thieu dau cau thi chia deu phan con lai.
 */
export function planSegments(n: number, lineStarts: number[], dur: number): Segment[] {
  if (n <= 0 || !(dur > 0)) return [];
  const MIN_GAP = Math.min(2, dur / n / 2);
  const cands = [...new Set(lineStarts.filter(s => s > MIN_GAP && s < dur - MIN_GAP).map(s => Math.round(s * 100) / 100))].sort((a, b) => a - b);
  const cuts: number[] = [];
  let prev = 0;
  for (let k = 1; k < n; k++) {
    const left = n - k; // so diem cat con lai tinh ca diem nay
    const target = prev + (dur - prev) / (left + 1);
    const maxCut = dur - left * MIN_GAP;
    let best: number | null = null;
    for (const c of cands) {
      if (c < prev + MIN_GAP || c > maxCut) continue;
      if (best === null || Math.abs(c - target) < Math.abs(best - target)) best = c;
    }
    // Dau cau xa qua (lech hon nua khoang deu) thi cat theo khoang deu
    const step = (dur - prev) / (left + 1);
    const cut = best !== null && Math.abs(best - target) <= step * 0.5 ? best : clamp(target, prev + MIN_GAP, maxCut);
    cuts.push(cut);
    prev = cut;
  }
  const edges = [0, ...cuts, dur];
  return Array.from({length: n}, (_, i) => ({photo: i, start: edges[i], end: edges[i + 1]}));
}

/** Diem doi anh tu moc loi: dau moi cau hat. */
export const lineStartsOf = (timing: LyricTiming | null) => (timing?.lines ?? []).map(l => l.start);

/** Anh nao (va do mo) can ve o thoi diem t. Anh sau phu len anh truoc trong khoang fade dau doan cua no. */
export type Layer = {seg: number; alpha: number; p: number};
export function frameAt(segs: Segment[], t: number, style: SlideStyle): Layer[] {
  if (!segs.length) return [];
  const fade = STYLE_INFO[style].fade;
  let i = segs.findIndex(s => t < s.end);
  if (i < 0) i = segs.length - 1;
  const prog = (k: number) => {
    const s = segs[k];
    // Chuyen dong keo dai qua phan fade cua anh sau de khong dung hinh luc dang mo dan
    return clamp((t - s.start) / Math.max(0.5, s.end - s.start + fade), 0, 1);
  };
  const cur: Layer = {seg: i, alpha: 1, p: prog(i)};
  if (fade > 0 && i > 0 && t - segs[i].start < fade) {
    return [{seg: i - 1, alpha: 1, p: prog(i - 1)}, {...cur, alpha: clamp((t - segs[i].start) / fade, 0, 1)}];
  }
  return [cur];
}

/** Do phong tai tien do p: anh chan phong vao, anh le phong ra. */
export const zoomAt = (seg: number, p: number, style: SlideStyle) => {
  const z = STYLE_INFO[style].zoom;
  const e = p * p * (3 - 2 * p) * 0.5 + p * 0.5; // nua tuyen tinh, nua em: bat dau va ket thuc mem
  return 1 + z * (seg % 2 === 0 ? e : 1 - e);
};

/**
 * Anh co nen "phu kin" khung khong: cat mat hon 38% dien tich anh thi dat anh vua khung tren nen mo cua chinh no
 * (anh ngang trong khung doc, anh doc trong khung ngang).
 */
export const coverOk = (w: number, h: number, W: number, H: number) => {
  const s = Math.max(W / w, H / h);
  return (W / s) * (H / s) / (w * h) >= 0.62;
};

/**
 * Cua so cat tren anh (toa do anh) cho khung W x H o do phong z: tam di tu giua anh toi diem chinh khi phong vao
 * (nguoc lai khi phong ra), roi kep trong anh.
 */
export function coverWindow(ph: {w: number; h: number; fx: number; fy: number}, W: number, H: number, z: number, seg: number, p: number) {
  const s = Math.max(W / ph.w, H / ph.h) * z;
  const ww = W / s;
  const wh = H / s;
  const q = seg % 2 === 0 ? p : 1 - p;
  const tx = ph.w / 2 + (ph.fx * ph.w - ph.w / 2) * (0.6 + 0.4 * q);
  const ty = ph.h / 2 + (ph.fy * ph.h - ph.h / 2) * (0.6 + 0.4 * q);
  const cx = clamp(tx, ww / 2, ph.w - ww / 2);
  const cy = clamp(ty, wh / 2, ph.h - wh / 2);
  return {x: cx - ww / 2, y: cy - wh / 2, w: ww, h: wh};
}

/** Khung polaroid (toa do khung hinh): vung anh va vien trang, nghieng xen ke. */
export function polaroidBox(ph: {w: number; h: number}, W: number, H: number, seg: number) {
  const portrait = H > W;
  const aspect = clamp(ph.w / ph.h, 0.75, 1.33);
  const maxW = W * (portrait ? 0.7 : 0.5);
  const maxH = H * (portrait ? 0.5 : 0.68);
  let pw = maxW;
  let phh = pw / aspect;
  if (phh > maxH) {
    phh = maxH;
    pw = phh * aspect;
  }
  const pad = pw * 0.05;
  const bottom = pw * 0.16;
  const cw = pw + pad * 2;
  const ch = phh + pad + bottom;
  return {cw, ch, pw, ph: phh, pad, angle: (seg % 2 === 0 ? -1 : 1) * 2.5 * (Math.PI / 180), cy: H * (portrait ? 0.45 : 0.47)};
}

// ── Phu de ASS (render server bang libass) ───────────────────────────────────────────────────────────

const assTime = (s: number) => {
  const cs = Math.max(0, Math.round(s * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const sec = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};
/** Be Vietnam Pro Bold: co chu ASS tinh theo ca dong nen lon hon co chu CSS; be ngang chu "Solsong" o co do. Tinh theo chieu cao bieu tuong. */
const LOGO_FS = 52 / 46;
const LOGO_WORD_W = 137.6 / 46;

/** Logo: goc duoi phai va chieu cao bieu tuong. Khung doc: to, nam giua, duoi loi hat. Khung ngang: nho o goc phai. */
export function logoAt(ratio: SlideRatio) {
  const [W, H] = RATIO_SIZE[ratio];
  if (W > H) return {right: W - 26, bottom: H - 26, size: 46};
  const size = 105;
  return {right: (W + (LOGO_LAYOUT.markW + LOGO_LAYOUT.gap + LOGO_WORD_W) * size) / 2, bottom: H - 34, size};
}

const assText = (s: string) => s.replace(/[{}\\]/g, '').replace(/\n/g, ' ');

/** Khung tieu de + loi chay (\kf to vang tung chu) + chu Solsong o goc, cho ffmpeg filter `subtitles`. */
export function buildAss(o: {ratio: SlideRatio; title: string; forLine: string; timing: LyricTiming | null; lyrics: boolean; dur: number}): string {
  const [W, H] = RATIO_SIZE[o.ratio];
  const portrait = H > W;
  const lyricSize = portrait ? 46 : 40;
  const titleSize = portrait ? 58 : 52;
  const marginV = portrait ? Math.round(H * 0.2) : Math.round(H * 0.1);
  const head = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${W}`,
    `PlayResY: ${H}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    // Mau ASS la &HAABBGGRR: vang #FFC63D = &H003DC6FF
    `Style: Lyric,Be Vietnam Pro,${lyricSize},&H003DC6FF,&H00FFFFFF,&H64100A0A,&H8C100A0A,-1,0,0,0,100,100,0,0,1,3,2,2,48,48,${marginV},1`,
    `Style: Title,Lora,${titleSize},&H00FFFFFF,&H00FFFFFF,&H78100A0A,&H8C100A0A,-1,0,0,0,100,100,0,0,1,3,2,8,48,48,${portrait ? 120 : 60},1`,
    `Style: For,Be Vietnam Pro,${Math.round(titleSize * 0.5)},&H00F0F0F0,&H00F0F0F0,&H78100A0A,&H8C100A0A,0,0,0,0,100,100,0,0,1,2,2,8,48,48,${(portrait ? 120 : 60) + Math.round(titleSize * 1.4)},1`,
    `Style: Mark,Be Vietnam Pro,40,&H00FFFFFF,&H00FFFFFF,&H00100808,&H00100808,-1,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const ev: string[] = [];
  const lines = o.lyrics ? (o.timing?.lines ?? []) : [];
  // Tieu de 4 giay dau (hoac toi cau hat dau neu som hon), mo dan vao/ra
  const titleEnd = Math.max(2.5, Math.min(4.5, (lines[0]?.start ?? 5) - 0.3));
  ev.push(`Dialogue: 0,${assTime(0.2)},${assTime(titleEnd)},Title,,0,0,0,,{\\fad(500,500)}${assText(o.title)}`);
  if (o.forLine) ev.push(`Dialogue: 0,${assTime(0.4)},${assTime(titleEnd)},For,,0,0,0,,{\\fad(500,500)}${assText(o.forLine)}`);
  const logo = logoAt(o.ratio);
  ev.push(...assLogo(logo.right, logo.bottom, logo.size, `${assTime(0)},${assTime(o.dur)}`, Math.round(LOGO_FS * logo.size), LOGO_WORD_W * logo.size));
  lines.forEach((l, i) => {
    const next = lines[i + 1]?.start ?? Infinity;
    const start = Math.max(titleEnd, l.start - 0.3);
    const end = Math.min(next - 0.05, l.end + 1.2, o.dur);
    if (end <= start + 0.2) return;
    const words = l.words.length ? l.words : [{w: l.text, start: l.start, end: l.end}];
    let at = start;
    let txt = '{\\fad(150,200)}';
    words.forEach((w, k) => {
      const ws = Math.max(at, w.start);
      if (ws > at + 0.01) txt += `{\\k${Math.round((ws - at) * 100)}}`;
      const we = Math.max(ws + 0.05, words[k + 1] ? Math.min(words[k + 1].start, w.end + 0.6) : w.end);
      txt += `{\\kf${Math.round((we - ws) * 100)}}${assText(w.w)}${k < words.length - 1 ? ' ' : ''}`;
      at = we;
    });
    ev.push(`Dialogue: 1,${assTime(start)},${assTime(end)},Lyric,,0,0,0,,${txt}`);
  });
  return [...head, ...ev, ''].join('\n');
}
