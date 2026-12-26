// Video lyric 9:16 cua Album, chep tu alPaint() trong ref/solsongs-v1.8.html: anh bia trong khung polaroid,
// song am theo nhac, logo solsong.ai. Ve tren canvas 540x960 (xem truoc) hoac 720x1280 (xuat).
import type {AlbumTheme, LyricTiming} from '../shared/album';

/** Chu chay theo loi: tam tat tu 2026-12-26 vi moc loi chua khop deu voi giong hat. Tat thi anh bia phong to lap cho trong. */
const SHOW_LYRICS: boolean = false;
const BRAND = 'solsong.ai';

export type Frame = {
  title: string;
  forName: string;
  sub: string;
  theme: AlbumTheme;
  cover: HTMLImageElement | null;
  /** Moc loi cua bai dang phat; null khi chua phat. */
  lines: LyricTiming['lines'] | null;
  /** Do dai doan dang phat (giay), de mo/tat dau cuoi. */
  dur: number;
  /** Muc am luong tu AnalyserNode (0-255), null khi chua phat. */
  levels: Uint8Array | null;
  /** Dong goi y khi chua phat. */
  hint: string;
};

const LOGO_B: [number, number, number][] = [
  [27.5, 108.6, 148.1], [42, 85.6, 157.7], [56.5, 73.3, 162.9], [71, 65.8, 166.1], [85.5, 61.6, 167.8], [100, 60.3, 168.4],
  [114.5, 61.6, 167.8], [129, 65.8, 166.1], [143.5, 73.3, 162.9], [158, 85.6, 157.7], [172.5, 108.6, 148.1],
];

function drawMark(c: CanvasRenderingContext2D, x: number, y: number, s: number, lw = 9.5) {
  const k = s / 172;
  c.save();
  c.translate(x, y);
  c.lineCap = 'round';
  c.lineWidth = lw * k;
  const g = c.createLinearGradient(0, 8 * k, 0, 86 * k);
  g.addColorStop(0, '#FFC63D');
  g.addColorStop(1, '#F0506E');
  // Ve het thanh mau trong 1 path roi moi ve bong tim: Safari iOS khi doi strokeStyle qua lai gradient <-> mau
  // theo tung thanh thi chi thanh dau dung gradient, cac thanh sau bi to tim.
  c.strokeStyle = g;
  c.beginPath();
  for (const [bx, ty] of LOGO_B) {
    c.moveTo((bx - 14) * k, (ty - 46) * k);
    c.lineTo((bx - 14) * k, (131 - 46) * k);
  }
  c.stroke();
  c.strokeStyle = 'rgba(122,90,248,.55)';
  c.beginPath();
  for (const [bx, , ry] of LOGO_B) {
    c.moveTo((bx - 14) * k, (141 - 46) * k);
    c.lineTo((bx - 14) * k, (ry - 46) * k);
  }
  c.stroke();
  c.restore();
}

type Word = {w: string; start: number; end: number; ww: number};

function wrapWords(c: CanvasRenderingContext2D, words: {w: string; start: number; end: number}[], maxW: number) {
  const rows: Word[][] = [[]];
  let w = 0;
  const sp = c.measureText(' ').width;
  for (const x of words) {
    const ww = c.measureText(x.w).width;
    const row = rows[rows.length - 1];
    if (row.length && w + sp + ww > maxW) {
      rows.push([]);
      w = 0;
    }
    const cur = rows[rows.length - 1];
    cur.push({...x, ww});
    w += (cur.length > 1 ? sp : 0) + ww;
  }
  return rows;
}

const spacing = (c: CanvasRenderingContext2D, v: string) => {
  if ('letterSpacing' in c) (c as CanvasRenderingContext2D & {letterSpacing: string}).letterSpacing = v;
};

/** Ve 1 khung hinh tai thoi diem t (giay). */
export function paint(ax: CanvasRenderingContext2D, t: number, f: Frame) {
  const W = ax.canvas.width;
  const H = ax.canvas.height;
  const k = W / 540;
  const dark = f.theme === 'dark';
  const C = {
    ink: dark ? '#fff' : '#2B1E3F',
    hi: '#F0506E',
    dim: dark ? 'rgba(255,255,255,.32)' : '#cdbfae',
    sub: dark ? '#d8cce6' : '#8f8577',
    next: dark ? 'rgba(255,255,255,.42)' : '#b5a999',
  };
  const g = ax.createLinearGradient(0, 0, 0, H);
  if (dark) {
    g.addColorStop(0, '#3a2552');
    g.addColorStop(0.55, '#2B1E3F');
    g.addColorStop(1, '#1b1530');
  } else {
    g.addColorStop(0, '#fdf9f3');
    g.addColorStop(1, '#f1e9dd');
  }
  ax.globalAlpha = 1;
  ax.fillStyle = g;
  ax.fillRect(0, 0, W, H);
  const rg = ax.createRadialGradient(W * 0.8, H * 0.05, 0, W * 0.8, H * 0.05, W * 0.9);
  rg.addColorStop(0, dark ? 'rgba(240,80,110,.25)' : 'rgba(255,198,61,.18)');
  rg.addColorStop(1, 'rgba(0,0,0,0)');
  ax.fillStyle = rg;
  ax.fillRect(0, 0, W, H);

  const playing = !!f.lines;
  const lines = f.lines ?? [];
  const first = lines[0]?.start ?? 3;
  const intro = Math.min(2.6, Math.max(1.6, first - 0.2));
  // Khung anh: [rong, cao anh, le duoi, cach mep tren, co chu ten bai, y ten bai, co chu dong phu, y dong phu]
  const [boxW, boxH, foot, topY, titleSize, titleY, subSize, subY] = SHOW_LYRICS ? [330, 300, 82, 88, 22, 36, 14, 60] : [430, 430, 94, 80, 28, 42, 17, 70];
  const pa = playing ? Math.min(1, Math.max(0, (t - intro + 0.4) / 0.8)) : 1;

  // Khung polaroid
  if (pa > 0) {
    ax.save();
    ax.globalAlpha = pa;
    const fw = boxW * k;
    const ph = boxH * k;
    const fy = (topY + Math.sin(t * 0.8) * 4) * k + (1 - pa) * 20 * k;
    const rot = ((-2.5 + Math.sin(t * 0.6) * 0.8) * Math.PI) / 180;
    ax.translate(W / 2, fy + 15 * k + ph / 2);
    ax.rotate(rot);
    ax.shadowColor = 'rgba(30,20,40,.28)';
    ax.shadowBlur = 30 * k;
    ax.shadowOffsetY = 14 * k;
    ax.fillStyle = '#fff';
    const top = -(15 * k + ph / 2);
    ax.fillRect(-fw / 2, top, fw, 15 * k + ph + foot * k);
    ax.shadowColor = 'transparent';
    const px = -fw / 2 + 15 * k;
    const py = top + 15 * k;
    const pw = fw - 30 * k;
    ax.save();
    ax.beginPath();
    ax.rect(px, py, pw, ph);
    ax.clip();
    if (f.cover) {
      const im = f.cover;
      const z = 1.04 + 0.03 * Math.sin(t * 0.25);
      const s = Math.max(pw / im.naturalWidth, ph / im.naturalHeight) * z;
      ax.drawImage(im, px + (pw - im.naturalWidth * s) / 2, py + (ph - im.naturalHeight * s) / 2, im.naturalWidth * s, im.naturalHeight * s);
    } else {
      const pg = ax.createLinearGradient(px, py, px + pw, py + ph);
      pg.addColorStop(0, '#f3d9c4');
      pg.addColorStop(1, '#e8b8c4');
      ax.fillStyle = pg;
      ax.fillRect(px, py, pw, ph);
      ax.fillStyle = '#8a6a5a';
      ax.textAlign = 'center';
      ax.font = `600 ${15 * k}px "Be Vietnam Pro",Arial`;
      ax.fillText('Ảnh bìa của bạn', 0, py + ph / 2);
    }
    ax.restore();
    ax.textAlign = 'center';
    ax.fillStyle = '#2B1E3F';
    ax.font = `italic 500 ${titleSize * k}px Lora,Georgia,serif`;
    ax.fillText(`“${f.title}”`, 0, py + ph + titleY * k, pw);
    if (f.sub) {
      ax.fillStyle = '#F0506E';
      ax.font = `italic 500 ${subSize * k}px Lora,Georgia,serif`;
      ax.fillText(f.sub, 0, py + ph + subY * k, pw);
    }
    ax.restore();
  }
  ax.textAlign = 'center';

  if (playing && t < intro) {
    // Gioi thieu: ten nguoi nhan
    const a = Math.min(1, t / 0.5, (intro - t) / 0.4);
    ax.globalAlpha = Math.max(0, a);
    const y0 = H * 0.5 - 40 * k;
    ax.fillStyle = '#F0506E';
    ax.font = `700 ${12 * k}px "Be Vietnam Pro",Arial`;
    spacing(ax, `${3 * k}px`);
    ax.fillText('BÀI HÁT TẶNG', W / 2, y0);
    spacing(ax, '0px');
    ax.fillStyle = C.ink;
    ax.font = `600 ${44 * k}px Lora,Georgia,serif`;
    ax.fillText(f.forName, W / 2, y0 + 52 * k, W * 0.86);
    if (f.sub) {
      ax.fillStyle = '#F0506E';
      ax.font = `italic 500 ${18 * k}px Lora,Georgia,serif`;
      ax.fillText(f.sub, W / 2, y0 + 84 * k);
    }
    ax.fillStyle = C.sub;
    ax.font = `500 ${15 * k}px "Be Vietnam Pro",Arial`;
    ax.fillText(`“${f.title}”`, W / 2, y0 + 116 * k, W * 0.86);
    ax.globalAlpha = 1;
  } else {
    // Loi: cau dang hat, chu da hat dam, chu dang hat mau hong, cau sau mo
    const i = lines.findIndex((l, j) => t >= l.start - 0.2 && t < (lines[j + 1]?.start ?? l.end + 1.2) - 0.05);
    const L = lines[i];
    if (L && SHOW_LYRICS) {
      ax.font = `700 ${30 * k}px "Be Vietnam Pro",Arial`;
      const rows = wrapWords(ax, L.words, 440 * k).slice(0, 3);
      const lh = 40 * k;
      const y0 = (560 - (rows.length - 1) * 20) * k;
      const sp = ax.measureText(' ').width;
      rows.forEach((row, ri) => {
        const tot = row.reduce((a, w, j) => a + w.ww + (j ? sp : 0), 0);
        let x = (W - tot) / 2;
        ax.textAlign = 'left';
        for (const w of row) {
          ax.fillStyle = t >= w.end ? C.ink : t >= w.start ? C.hi : C.dim;
          ax.fillText(w.w, x, y0 + ri * lh);
          x += w.ww + sp;
        }
      });
      ax.textAlign = 'center';
      const N = lines[i + 1];
      if (N) {
        ax.fillStyle = C.next;
        ax.font = `500 ${16 * k}px "Be Vietnam Pro",Arial`;
        let s = N.text;
        while (ax.measureText(`${s}…`).width > 420 * k && s.length > 4) s = s.slice(0, -1);
        ax.fillText(s.length < N.text.length ? `${s}…` : s, W / 2, 668 * k);
      }
    } else if (!playing) {
      ax.fillStyle = C.dim;
      ax.font = `600 ${20 * k}px "Be Vietnam Pro",Arial`;
      ax.fillText(f.hint, W / 2, (SHOW_LYRICS ? 580 : 675) * k);
    }
  }

  // Song am
  const n = 33;
  const bw = 4.2 * k;
  const gap = 5 * k;
  const x0 = W / 2 - (n * bw + (n - 1) * gap) / 2;
  const yc = 735 * k;
  const wg = ax.createLinearGradient(0, yc - 30 * k, 0, yc + 30 * k);
  wg.addColorStop(0, '#FFC63D');
  wg.addColorStop(1, '#F0506E');
  ax.fillStyle = wg;
  const lv = f.levels;
  for (let j = 0; j < n; j++) {
    const d = Math.abs(j - (n - 1) / 2);
    const m = d / ((n - 1) / 2);
    const base = lv
      ? Math.min(1, 0.12 + (lv[Math.min(lv.length - 1, 1 + Math.floor(d * 0.38))] / 255) * 1.5 * (0.75 + 0.25 * Math.sin(t * 9 + j * 1.7)))
      : 0.18 + 0.12 * Math.sin(t * 3 + j);
    const h = Math.max(4 * k, (1 - m * 0.45) * base * 52 * k);
    ax.beginPath();
    if (ax.roundRect) ax.roundRect(x0 + j * (bw + gap), yc - h / 2, bw, h, bw / 2);
    else ax.rect(x0 + j * (bw + gap), yc - h / 2, bw, h);
    ax.fill();
  }

  // Thuong hieu: to va net day hon thiet ke de con ro khi video bi app chat nen lai
  const bwid = 46 * k;
  const bgap = 12 * k;
  ax.font = `600 ${24 * k}px Sora,"Be Vietnam Pro",Arial`;
  const tw = ax.measureText(BRAND).width;
  const bx = (W - (bwid + bgap + tw)) / 2;
  drawMark(ax, bx, 850 * k, bwid, 14);
  ax.textAlign = 'left';
  ax.fillStyle = C.ink;
  ax.fillText(BRAND, bx + bwid + bgap, 877 * k);
  ax.textAlign = 'center';
  ax.fillStyle = C.sub;
  ax.font = `500 ${9.5 * k}px "DM Sans","Be Vietnam Pro",Arial`;
  spacing(ax, `${3 * k}px`);
  ax.fillText('SOUND YOU CAN SEE', W / 2, 905 * k);
  spacing(ax, '0px');

  // Mo dan dau va cuoi bai
  if (playing) {
    const e = Math.min(t / 0.5, (f.dur - t) / 0.8);
    if (e < 1) {
      const a = 1 - Math.max(0, e);
      ax.fillStyle = dark ? `rgba(27,21,48,${a})` : `rgba(253,249,243,${a})`;
      ax.fillRect(0, 0, W, H);
    }
  }
}

export const loadImage = (url: string) =>
  new Promise<HTMLImageElement>((ok, fail) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => ok(im);
    im.onerror = () => fail(new Error('Không đọc được ảnh'));
    im.src = url;
  });

/** Dinh dang MediaRecorder trinh duyet ho tro, uu tien MP4. */
export const recorderMime = () =>
  ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find(
    x => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(x),
  ) ?? null;
