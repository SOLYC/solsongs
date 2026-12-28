// Logo Solsong dong len video: mot bo net ve cho canvas (xem truoc, phim ca nhac) va phu de ASS (video anh ky niem dung tren Modal).
// Video ban hat dung anh ve tu cung bo net nay: tools/modal/solsong-logo-2.png.

/** 11 thanh song am: [x, dinh thanh tren, day bong]. Khung 200 x 200. */
export const LOGO_BARS: [number, number, number][] = [
  [27.5, 108.6, 148.1], [42, 85.6, 157.7], [56.5, 73.3, 162.9], [71, 65.8, 166.1], [85.5, 61.6, 167.8], [100, 60.3, 168.4],
  [114.5, 61.6, 167.8], [129, 65.8, 166.1], [143.5, 73.3, 162.9], [158, 85.6, 157.7], [172.5, 108.6, 148.1],
];
export const LOGO_WORD = 'Solsong';
/** Ty le theo chieu cao bieu tuong: be ngang bieu tuong, khoang cach, co chu. */
export const LOGO_LAYOUT = {markW: 1.32, gap: 0.22, font: 0.74};
/** Net day hon logo tren web de con ro khi video bi app chat nen lai. */
const LW = 11.5;
const X0 = 21.75;
const Y0 = 54.55;
/** 1 don vi khung ve = bao nhieu phan chieu cao bieu tuong. */
const UNIT = LOGO_LAYOUT.markW / 156.5;

const FROM = [0xff, 0xc6, 0x3d];
const TO = [0xf0, 0x50, 0x6e];
const BANDS = 10;
const bgr = (c: number[]) => [...c].reverse().map(v => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();

/** Cac dong ASS ve logo suot video, goc duoi phai la (right, bottom). `s`: chieu cao bieu tuong theo PlayRes. */
export function assLogo(right: number, bottom: number, s: number, time: string, fontSize: number, wordW: number): string[] {
  const u = s * UNIT;
  const x = right - wordW - (LOGO_LAYOUT.markW + LOGO_LAYOUT.gap) * s;
  const y = bottom - s;
  // Toa do hinh ve nhan 8 (\p4) de giu phan le
  const n = (v: number) => Math.round(v * u * 8);
  const bar = (cx: number, top: number, end: number) => {
    const [l, r, m] = [n(cx - LW / 2 - X0), n(cx + LW / 2 - X0), n(cx - X0)];
    const [t, b, h] = [n(top - LW / 2 - Y0), n(end + LW / 2 - Y0), n(LW / 2)];
    const c = Math.round(h * 0.4477);
    return `m ${l} ${t + h} b ${l} ${t + h - (h - c)} ${m - (h - c)} ${t} ${m} ${t} b ${m + (h - c)} ${t} ${r} ${t + c} ${r} ${t + h} l ${r} ${b - h} `
      + `b ${r} ${b - c} ${m + (h - c)} ${b} ${m} ${b} b ${m - (h - c)} ${b} ${l} ${b - c} ${l} ${b - h}`;
  };
  const up = LOGO_BARS.map(([cx, top]) => bar(cx, top, 131)).join(' ');
  const down = LOGO_BARS.map(([cx, , end]) => bar(cx, 141, end)).join(' ');
  const ev = (layer: number, tags: string, body: string) => `Dialogue: ${layer},${time},Mark,,0,0,0,,{${tags}}${body}`;
  const at = `\\an7\\pos(${x.toFixed(1)},${y.toFixed(1)})`;
  const word = `\\an6\\pos(${right},${(y + s * 0.41).toFixed(1)})\\fs${fontSize}`;
  const dark = `\\1c&H100808&\\3c&H100808&\\1a&H50&\\3a&H50&\\bord${(s * 0.055).toFixed(1)}\\blur${(s * 0.07).toFixed(1)}`;
  const top = 60.3 - LW / 2 - Y0;
  const step = (131 + LW / 2 - Y0 - top) / BANDS;
  return [
    ev(0, `${at}${dark}\\p4`, `${up} ${down}{\\p0}`),
    ev(0, `${word}${dark}`, LOGO_WORD),
    // ASS khong co chuyen mau: cat hinh thanh cac dai ngang, moi dai mot mau
    ...Array.from({length: BANDS}, (_, i) => {
      const y1 = Math.round(y + (top + i * step) * u) - (i ? 0 : 2);
      const y2 = Math.round(y + (top + (i + 1) * step) * u) + (i === BANDS - 1 ? 2 : 0);
      const k = i / (BANDS - 1);
      return ev(1, `${at}\\clip(0,${y1},9999,${y2})\\1c&H${bgr(FROM.map((v, j) => v + (TO[j] - v) * k))}&\\bord0\\p4`, `${up}{\\p0}`);
    }),
    ev(1, `${at}\\1c&HFF8BA4&\\bord0\\p4`, `${down}{\\p0}`),
    ev(1, `${word}\\bord0`, LOGO_WORD),
  ];
}

/** Ve logo len canvas. (x, y): goc tren trai, hoac goc duoi phai khi `fromRight`. `s`: chieu cao bieu tuong. `lift`: day chu len xuong, theo `s`. */
export function drawLogo(c: CanvasRenderingContext2D, x: number, y: number, s: number, fromRight = false, lift = 0) {
  const {markW, gap, font} = LOGO_LAYOUT;
  c.save();
  c.font = `700 ${s * font}px "Be Vietnam Pro", Arial, sans-serif`;
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.translate(fromRight ? x - (markW + gap) * s - c.measureText(LOGO_WORD).width : x, fromRight ? y - s : y);
  // Bong tinh theo pixel that cua canvas, khong theo ty le dang ve
  const px = c.getTransform().a;
  c.shadowColor = 'rgba(8,8,16,.75)';
  c.shadowBlur = s * 0.16 * px;
  c.lineCap = 'round';
  c.lineWidth = LW * s * UNIT;
  const X = (v: number) => (v - X0) * s * UNIT;
  const Y = (v: number) => (v - Y0) * s * UNIT;
  const g = c.createLinearGradient(0, Y(54), 0, Y(134));
  g.addColorStop(0, '#FFC63D');
  g.addColorStop(1, '#F0506E');
  const bars = (style: string | CanvasGradient, from: (b: [number, number, number]) => [number, number]) => {
    c.strokeStyle = style;
    c.beginPath();
    for (const b of LOGO_BARS) {
      const [a, z] = from(b);
      c.moveTo(X(b[0]), Y(a));
      c.lineTo(X(b[0]), Y(z));
    }
    c.stroke();
  };
  // Hai luot: luot dau chu yeu de bong dam hon tren nen sang
  for (let i = 0; i < 2; i++) {
    bars('#a48bff', b => [141, b[2]]);
    bars(g, b => [b[1], 131]);
    c.fillStyle = '#fff';
    c.fillText(LOGO_WORD, (markW + gap) * s, s * (0.555 + lift));
  }
  c.restore();
}
