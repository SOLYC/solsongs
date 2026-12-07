// Karaoke: file loi co moc (LRC, SRT) va video karaoke 16:9 (nhac nen bo giong + loi to mau theo tung chu).
// Video ve tren canvas 1280x720, dung tung khung thanh MP4 (videoExport.ts) giong xuat video lyric cua Album.
import type {LyricTiming} from '../shared/album';
import {recorderMime} from './lyricVideo';
import {canExportMp4, exportMp4} from './videoExport';

type Lines = LyricTiming['lines'];

const pad = (n: number, w = 2) => String(Math.floor(n)).padStart(w, '0');

/** File LRC: moi cau 1 dong [mm:ss.xx]. */
export function toLrc(lines: Lines, title: string, artist = 'Sol Songs'): string {
  const ts = (t: number) => `${pad(t / 60)}:${pad(t % 60)}.${pad((t % 1) * 100)}`;
  return [`[ti:${title}]`, `[ar:${artist}]`, '[by:Sol Songs]', ...lines.map(l => `[${ts(l.start)}]${l.text}`), ''].join('\n');
}

/** File phu de SRT. */
export function toSrt(lines: Lines): string {
  const ts = (t: number) => `${pad(t / 3600)}:${pad((t % 3600) / 60)}:${pad(t % 60)},${pad((t % 1) * 1000, 3)}`;
  return lines.map((l, i) => `${i + 1}\n${ts(l.start)} --> ${ts(l.end)}\n${l.text}\n`).join('\n');
}

export type KaraokeFrame = {title: string; sub: string; cover: HTMLImageElement | null; lines: Lines};

export const KW = 1280;
export const KH = 720;
const GOLD = '#FFC63D';
/** Nghi giua 2 cau lau hon chung nay thi an loi, dem nguoc 3 giay truoc cau tiep. */
const GAP_SEC = 6;
const COUNT_SEC = 3;

/** Nen: anh bia phong to tu ban nho (mo, chay duoc ca tren Safari khong co ctx.filter) + lop toi. Ve 1 lan. */
function background(cover: HTMLImageElement | null): HTMLCanvasElement {
  const bg = document.createElement('canvas');
  bg.width = KW;
  bg.height = KH;
  const c = bg.getContext('2d')!;
  const g = c.createLinearGradient(0, 0, KW, KH);
  g.addColorStop(0, '#3a1f4f');
  g.addColorStop(0.55, '#7a3550');
  g.addColorStop(1, '#e0743a');
  c.fillStyle = g;
  c.fillRect(0, 0, KW, KH);
  if (cover) {
    const tiny = document.createElement('canvas');
    tiny.width = 32;
    tiny.height = 18;
    const t = tiny.getContext('2d')!;
    const s = Math.max(32 / cover.width, 18 / cover.height);
    t.drawImage(cover, (32 - cover.width * s) / 2, (18 - cover.height * s) / 2, cover.width * s, cover.height * s);
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    if (typeof (c as {filter?: unknown}).filter === 'string') {
      // Trinh duyet co ctx.filter: lam mo that tu anh goc (tran ra ngoai 60px de mep khong bi nhat)
      const k = Math.max((KW + 120) / cover.width, (KH + 120) / cover.height);
      c.filter = 'blur(36px)';
      c.drawImage(cover, (KW - cover.width * k) / 2, (KH - cover.height * k) / 2, cover.width * k, cover.height * k);
      c.filter = 'none';
    } else c.drawImage(tiny, 0, 0, KW, KH);
  }
  const shade = c.createLinearGradient(0, 0, 0, KH);
  shade.addColorStop(0, 'rgba(10,6,20,.45)');
  shade.addColorStop(0.55, 'rgba(10,6,20,.35)');
  shade.addColorStop(1, 'rgba(10,6,20,.8)');
  c.fillStyle = shade;
  c.fillRect(0, 0, KW, KH);
  return bg;
}

const FONT = '"Be Vietnam Pro", system-ui, sans-serif';

/** 1 dong loi: chu trang vien toi, phan da hat to vang tu trai qua phai theo moc tung chu. */
function drawLine(c: CanvasRenderingContext2D, l: Lines[number], t: number, y: number) {
  let size = 52;
  c.font = `600 ${size}px ${FONT}`;
  const full = c.measureText(l.text).width;
  if (full > KW - 120) {
    size = Math.floor((size * (KW - 120)) / full);
    c.font = `600 ${size}px ${FONT}`;
  }
  const space = c.measureText(' ').width;
  const ws = l.words.length ? l.words : [{w: l.text, start: l.start, end: l.end}];
  const widths = ws.map(w => c.measureText(w.w).width);
  const total = widths.reduce((a, b) => a + b, 0) + space * (ws.length - 1);
  let x = (KW - total) / 2;
  c.textBaseline = 'alphabetic';
  c.lineJoin = 'round';
  c.lineWidth = Math.max(4, size / 8);
  c.strokeStyle = 'rgba(20,10,30,.9)';
  ws.forEach((w, i) => {
    const f = Math.max(0, Math.min(1, (t - w.start) / Math.max(0.05, w.end - w.start)));
    c.fillStyle = '#fff';
    c.strokeText(w.w, x, y);
    c.fillText(w.w, x, y);
    if (f > 0) {
      c.save();
      c.beginPath();
      c.rect(x - 4, y - size * 1.2, widths[i] * f + (f === 1 ? 8 : 4), size * 1.7);
      c.clip();
      c.fillStyle = GOLD;
      c.strokeText(w.w, x, y);
      c.fillText(w.w, x, y);
      c.restore();
    }
    x += widths[i] + space;
  });
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

/** Ve 1 khung tai giay `t`. `bg` lay tu karaokePainter. */
function paintKaraoke(c: CanvasRenderingContext2D, bg: HTMLCanvasElement, t: number, f: KaraokeFrame) {
  c.drawImage(bg, 0, 0);
  // Tieu de va anh bia
  c.textAlign = 'left';
  c.fillStyle = GOLD;
  c.font = `700 22px ${FONT}`;
  c.fillText('♪ SOL SONGS · KARAOKE', 60, 70);
  c.fillStyle = '#fff';
  c.font = `400 54px Lora, Georgia, serif`;
  let title = f.title;
  while (c.measureText(title).width > 720 && title.length > 4) title = `${title.slice(0, -2).trimEnd()}…`;
  c.fillText(title, 60, 148);
  c.fillStyle = 'rgba(255,255,255,.78)';
  c.font = `400 24px ${FONT}`;
  c.fillText(f.sub, 60, 190);
  if (f.cover) {
    const s = 300;
    const x = KW - 60 - s;
    const y = 50;
    c.save();
    roundRect(c, x, y, s, s, 18);
    c.clip();
    const k = Math.max(s / f.cover.width, s / f.cover.height);
    c.drawImage(f.cover, x + (s - f.cover.width * k) / 2, y + (s - f.cover.height * k) / 2, f.cover.width * k, f.cover.height * k);
    c.restore();
  }

  // Loi: 2 o, cau chan o tren, cau le o duoi. Cau dang hat la cau cuoi cung da bat dau.
  const L = f.lines;
  if (!L.length) return;
  let cur = -1;
  for (let i = 0; i < L.length; i++) if (L[i].start <= t) cur = i;
  const next = L[cur + 1];
  const resting = cur < 0 ? true : !!next && t > L[cur].end + 0.6 && next.start - L[cur].end > GAP_SEC;
  if (cur >= 0 && !next && t > L[cur].end + 1.5) return;
  if (resting && next && next.start - t > COUNT_SEC + 1 && cur >= 0) return;
  // Nghi (dau bai hoac giua bai): hien 2 cau sap toi + cham dem nguoc
  const base = resting ? cur + 1 : cur;
  if (resting && next && next.start - t <= COUNT_SEC) {
    const n = Math.ceil(next.start - t);
    c.textAlign = 'left';
    for (let i = 0; i < 3; i++) {
      c.fillStyle = i < n ? GOLD : 'rgba(255,255,255,.25)';
      c.beginPath();
      c.arc(KW / 2 - 40 + i * 40, 528, 10, 0, Math.PI * 2);
      c.fill();
    }
  }
  const top = base % 2 === 0 ? base : base + 1;
  const bot = base % 2 === 0 ? base + 1 : base;
  if (L[top]) drawLine(c, L[top], t, 600);
  if (L[bot]) drawLine(c, L[bot], t, 672);
}

/** Ham ve cho 1 bai: tinh nen 1 lan, tra ham ve tung khung. */
export function karaokePainter(f: KaraokeFrame) {
  const bg = background(f.cover);
  return (c: CanvasRenderingContext2D, t: number) => paintKaraoke(c, bg, t, f);
}

/**
 * Xuat video karaoke. Cach chinh: dung tung khung va dong goi MP4 tua duoc (videoExport.ts), nhanh hon thoi gian that
 * va khong dung hinh khi tab bi che. Trinh duyet khong ma hoa duoc H.264/AAC thi ghi theo thoi gian that nhu cu.
 * `ac` phai tao ngay trong luc bam nut (Safari chan am thanh tao sau await). Ham nay dong `ac` khi xong.
 * Tra ve {done, cancel}; `onTick(giay, tong, thoiGianThat)` de hien tien do.
 */
export function recordKaraoke(
  ac: AudioContext,
  canvas: HTMLCanvasElement,
  audio: AudioBuffer,
  f: KaraokeFrame,
  onTick: (sec: number, total: number, realtime: boolean) => void,
) {
  let cancelled = false;
  let live: ReturnType<typeof recordRealtime> | null = null;
  const done = (async (): Promise<Blob | null> => {
    canvas.width = KW;
    canvas.height = KH;
    if (await canExportMp4(KW, KH, audio.sampleRate, audio.numberOfChannels)) {
      const c = canvas.getContext('2d')!;
      const paint = karaokePainter(f);
      try {
        return await exportMp4({
          canvas,
          audio,
          bitrate: 2e6,
          draw: t => paint(c, t),
          onProgress: (sec, total) => onTick(sec, total, false),
          cancelled: () => cancelled,
        });
      } finally {
        void ac.close();
      }
    }
    if (cancelled) {
      void ac.close();
      return null;
    }
    live = recordRealtime(ac, canvas, audio, f, (sec, total) => onTick(sec, total, true));
    return live.done;
  })();
  return {
    done,
    cancel: () => {
      cancelled = true;
      live?.cancel();
    },
  };
}

/** Cach cu: phat nhac nen va ghi canvas bang MediaRecorder. Mat dung bang do dai bai, tab phai hien tren man hinh. */
function recordRealtime(ac: AudioContext, canvas: HTMLCanvasElement, audio: AudioBuffer, f: KaraokeFrame, onTick: (sec: number, total: number) => void) {
  const mime = recorderMime();
  if (!mime) throw new Error('Trình duyệt chưa hỗ trợ xuất video, hãy dùng Chrome hoặc Safari mới.');
  canvas.width = KW;
  canvas.height = KH;
  const c = canvas.getContext('2d')!;
  const paint = karaokePainter(f);
  void ac.resume();
  const dest = ac.createMediaStreamDestination();
  const src = ac.createBufferSource();
  src.buffer = audio;
  src.connect(dest);
  src.connect(ac.destination);
  const stream = canvas.captureStream(30);
  dest.stream.getAudioTracks().forEach(x => stream.addTrack(x));
  const rec = new MediaRecorder(stream, {mimeType: mime, videoBitsPerSecond: 5e6});
  const chunks: Blob[] = [];
  let raf = 0;
  let cancelled = false;
  const done = new Promise<Blob | null>((ok, fail) => {
    rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      cancelAnimationFrame(raf);
      stream.getTracks().forEach(x => x.stop());
      void ac.close();
      ok(cancelled ? null : new Blob(chunks, {type: mime.split(';')[0]}));
    };
    rec.onerror = () => fail(new Error('Ghi video lỗi'));
  });
  paint(c, 0);
  rec.start(250);
  const t0 = ac.currentTime + 0.15;
  src.start(t0);
  const loop = () => {
    const t = Math.max(0, ac.currentTime - t0);
    paint(c, t);
    onTick(Math.min(t, audio.duration), audio.duration);
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  src.onended = () => rec.state === 'recording' && rec.stop();
  return {
    done,
    cancel: () => {
      cancelled = true;
      try {
        src.stop();
      } catch {
        /* chua chay */
      }
      if (rec.state === 'recording') rec.stop();
    },
  };
}
