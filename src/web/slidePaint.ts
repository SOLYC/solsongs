// Xem truoc video anh ky niem tren canvas: cung cong thuc voi ban MP4 dung tren Modal (tools/modal/slides_render.py),
// lay tu src/shared/slideshow.ts. Ve o toa do khung that (720x1280 / 1280x720), canvas thu nho bang setTransform.
import type {LyricTiming} from '../shared/album';
import {coverOk, coverWindow, frameAt, polaroidBox, RATIO_SIZE, type Segment, type SlidePhoto, type SlideRatio, type SlideStyle, zoomAt} from '../shared/slideshow';

export type PaintPhoto = SlidePhoto & {img: HTMLImageElement | ImageBitmap | null};
type Prep = {mode: 'cover' | 'fit' | 'polaroid'; bg: HTMLCanvasElement | null};
const prepCache = new WeakMap<object, Map<string, Prep>>();

function prep(ph: PaintPhoto, W: number, H: number, style: SlideStyle): Prep | null {
  const img = ph.img;
  if (!img) return null;
  const key = `${W}x${H}:${style}`;
  let m = prepCache.get(img);
  if (!m) prepCache.set(img, (m = new Map()));
  const hit = m.get(key);
  if (hit) return hit;
  const mode = style === 'polaroid' ? 'polaroid' : coverOk(img.width, img.height, W, H) ? 'cover' : 'fit';
  let bg: HTMLCanvasElement | null = null;
  if (mode !== 'cover') {
    // Nen mo: cat phu kin khung, thu nho 1/10 roi phong len (lam min = mo), toi lai
    const s = Math.max(W / img.width, H / img.height);
    const cw = W / s;
    const ch = H / s;
    const small = document.createElement('canvas');
    small.width = Math.max(1, Math.round(W / 10));
    small.height = Math.max(1, Math.round(H / 10));
    const sx = small.getContext('2d')!;
    sx.filter = 'blur(2px)';
    sx.drawImage(img, (img.width - cw) / 2, (img.height - ch) / 2, cw, ch, 0, 0, small.width, small.height);
    bg = document.createElement('canvas');
    bg.width = W;
    bg.height = H;
    const bx = bg.getContext('2d')!;
    bx.imageSmoothingQuality = 'high';
    bx.drawImage(small, 0, 0, W, H);
    bx.fillStyle = 'rgba(0,0,0,.45)';
    bx.fillRect(0, 0, W, H);
  }
  const out = {mode, bg} as Prep;
  m.set(key, out);
  return out;
}

function drawSlide(c: CanvasRenderingContext2D, ph: PaintPhoto, seg: number, p: number, style: SlideStyle, W: number, H: number, dy: number) {
  const img = ph.img;
  const pr = prep(ph, W, H, style);
  if (!img || !pr) {
    c.fillStyle = '#2b2440';
    c.fillRect(0, 0, W, H);
    return;
  }
  const real = {w: img.width, h: img.height, fx: ph.fx, fy: ph.fy};
  const z = zoomAt(seg, p, style);
  if (pr.mode === 'cover') {
    const r = coverWindow(real, W, H, z, seg, p);
    c.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, W, H);
    return;
  }
  c.drawImage(pr.bg!, 0, 0);
  if (pr.mode === 'fit') {
    const s = Math.min(W / img.width, H / img.height) * 0.94 * (1 + (z - 1) * 0.5);
    const fw = img.width * s;
    const fh = img.height * s;
    c.drawImage(img, (W - fw) / 2, (H - fh) / 2, fw, fh);
    return;
  }
  const b = polaroidBox(real, W, H, seg);
  const r = coverWindow(real, b.pw, b.ph, 1, 0, 1);
  c.save();
  c.translate(W / 2, b.cy + dy);
  c.rotate(b.angle);
  c.scale(z, z);
  c.shadowColor = 'rgba(0,0,0,.45)';
  c.shadowBlur = 24;
  c.shadowOffsetY = 8;
  c.fillStyle = '#fff';
  c.fillRect(-b.cw / 2, -b.ch / 2, b.cw, b.ch);
  c.shadowColor = 'transparent';
  c.drawImage(img, r.x, r.y, r.w, r.h, -b.cw / 2 + b.pad, -b.ch / 2 + b.pad, b.pw, b.ph);
  c.restore();
}

export type SlideFrame = {
  ratio: SlideRatio;
  style: SlideStyle;
  photos: PaintPhoto[];
  segs: Segment[];
  title: string;
  forLine: string;
  /** null: tat loi. */
  timing: LyricTiming | null;
  dur: number;
};

/** Ve 1 khung hinh o giay t len canvas (canvas.width = W * k). */
export function paintSlides(c: CanvasRenderingContext2D, t: number, f: SlideFrame) {
  const [W, H] = RATIO_SIZE[f.ratio];
  const k = c.canvas.width / W;
  c.setTransform(k, 0, 0, k, 0, 0);
  c.globalAlpha = 1;
  c.fillStyle = '#141a2b';
  c.fillRect(0, 0, W, H);
  for (const l of frameAt(f.segs, t, f.style)) {
    const ph = f.photos[f.segs[l.seg].photo];
    if (!ph) continue;
    c.globalAlpha = l.alpha;
    drawSlide(c, ph, l.seg, l.p, f.style, W, H, f.style === 'polaroid' ? (1 - l.alpha) * H * 0.05 : 0);
  }
  c.globalAlpha = 1;
  paintText(c, t, f, W, H);
}

function paintText(c: CanvasRenderingContext2D, t: number, f: SlideFrame, W: number, H: number) {
  const portrait = H > W;
  const lines = f.timing?.lines ?? [];
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.shadowColor = 'rgba(10,10,16,.7)';
  c.shadowBlur = 8;
  // Tieu de vai giay dau
  const titleEnd = Math.max(2.5, Math.min(4.5, (lines[0]?.start ?? 5) - 0.3));
  const ta = Math.min(1, Math.max(0, Math.min((t - 0.2) / 0.5, (titleEnd - t) / 0.5)));
  if (ta > 0) {
    const ts = portrait ? 58 : 52;
    const top = portrait ? 120 : 60;
    c.globalAlpha = ta;
    c.fillStyle = '#fff';
    c.font = `700 ${ts}px Lora, Georgia, serif`;
    c.fillText(f.title, W / 2, top + ts * 0.9, W - 96);
    if (f.forLine) {
      c.font = `400 ${Math.round(ts * 0.5)}px "Be Vietnam Pro", sans-serif`;
      c.fillStyle = '#f0f0f0';
      c.fillText(f.forLine, W / 2, top + ts * 1.4 + ts * 0.5, W - 96);
    }
    c.globalAlpha = 1;
  }
  c.font = `700 ${portrait ? 26 : 24}px Lora, Georgia, serif`;
  c.fillStyle = 'rgba(255,255,255,.82)';
  c.textAlign = 'right';
  c.fillText('Solsong', W - 28, H - 28);
  // Loi: cau dang hat, chu da hat to vang (giong \kf cua ban MP4)
  const i = lines.findIndex((l, n) => t >= Math.max(titleEnd, l.start - 0.3) && t < Math.min((lines[n + 1]?.start ?? Infinity) - 0.05, l.end + 1.2));
  if (i >= 0) {
    const l = lines[i];
    const size = portrait ? 46 : 40;
    c.font = `700 ${size}px "Be Vietnam Pro", sans-serif`;
    c.textAlign = 'left';
    const words = l.words.length ? l.words : [{w: l.text, start: l.start, end: l.end}];
    const sp = c.measureText(' ').width;
    // Chia 2 dong neu qua rong
    const maxW = W - 96;
    const rows: (typeof words)[] = [[]];
    let rw = 0;
    for (const w of words) {
      const ww = c.measureText(w.w).width;
      if (rows[rows.length - 1].length && rw + sp + ww > maxW) {
        rows.push([]);
        rw = 0;
      }
      rows[rows.length - 1].push(w);
      rw += (rw ? sp : 0) + ww;
    }
    const base = H - (portrait ? H * 0.2 : H * 0.1);
    rows.forEach((row, ri) => {
      const total = row.reduce((a, w, k) => a + c.measureText(w.w).width + (k ? sp : 0), 0);
      let x = (W - total) / 2;
      const y = base - (rows.length - 1 - ri) * size * 1.25;
      for (const w of row) {
        const ww = c.measureText(w.w).width;
        const next = words[words.indexOf(w) + 1];
        const we = Math.max(w.start + 0.05, next ? Math.min(next.start, w.end + 0.6) : w.end);
        const prog = Math.max(0, Math.min(1, (t - w.start) / (we - w.start)));
        c.fillStyle = '#fff';
        c.fillText(w.w, x, y);
        if (prog > 0) {
          c.save();
          c.beginPath();
          c.rect(x, y - size, ww * prog, size * 1.4);
          c.clip();
          c.fillStyle = '#FFC63D';
          c.fillText(w.w, x, y);
          c.restore();
        }
        x += ww + sp;
      }
    });
  }
  c.shadowColor = 'transparent';
  c.shadowBlur = 0;
}

export const loadBitmap = (url: string) =>
  new Promise<HTMLImageElement>((ok, bad) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => ok(img);
    img.onerror = () => bad(new Error('Không tải được ảnh.'));
    img.src = url;
  });
