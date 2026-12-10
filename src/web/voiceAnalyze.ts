// "Giong cua toi": phan tich ban thu giong trong trinh duyet (port tu ref/solsongs-v3.4-v3.html: YIN rut gon + FFT do do sang),
// them buoc tu kiem mau truoc khi nhan (do dai, vo tieng, am luong, on nen, dang hat) theo docs/research/giong-cua-toi.md.

export type VoiceProfile = {
  lo: number;
  hi: number;
  med: number;
  range: number;
  /** Vd "Nữ trung". */
  type: string;
  typeEn: string;
  gender: 'female' | 'male';
  bright: number;
  acc: number;
  contour: (number | null)[];
  dur: number;
};

export type VoiceCheck = {label: string; ok: boolean};
export type VoiceAnalysis = {profile: VoiceProfile | null; checks: VoiceCheck[]; error: string | null};

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const MIN_SEC = 15;
export const MAX_SEC = 45;

function fft(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    const wr = Math.cos(a);
    const wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const k = i + j + len / 2;
        const ur = re[i + j];
        const ui = im[i + j];
        const vr = re[k] * cr - im[k] * ci;
        const vi = re[k] * ci + im[k] * cr;
        re[i + j] = ur + vr;
        im[i + j] = ui + vi;
        re[k] = ur - vr;
        im[k] = ui - vi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

const TYPES: [number, string, string][] = [
  [50, 'Nam trầm', 'Bass'], [55, 'Nam trung', 'Baritone'], [60, 'Nam cao', 'Tenor'],
  [65, 'Nữ trầm', 'Alto'], [69, 'Nữ trung', 'Mezzo-soprano'], [200, 'Nữ cao', 'Soprano'],
];

export function analyzeVoice(buf: AudioBuffer): VoiceAnalysis {
  const raw = buf.getChannelData(0);
  const dur = buf.duration;
  // Vo tieng: mau cham tran (|x| >= 0.99)
  let clipped = 0;
  for (let i = 0; i < raw.length; i++) if (Math.abs(raw[i]) >= 0.99) clipped++;
  const clipFrac = clipped / Math.max(1, raw.length);

  const SR = 16000;
  const ratio = buf.sampleRate / SR;
  const N = Math.floor(raw.length / ratio);
  const x = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let s = 0;
    const a = Math.floor(i * ratio);
    const b = Math.floor((i + 1) * ratio);
    for (let j = a; j < b; j++) s += raw[j];
    x[i] = s / Math.max(1, b - a);
  }
  const W = 1024;
  const H = 320;
  const tMin = 16;
  const tMax = 246;
  const L = W - tMax;
  const rms: number[] = [];
  for (let p = 0; p + W < N; p += H) {
    let r = 0;
    for (let i = 0; i < W; i++) r += x[p + i] * x[p + i];
    rms.push(Math.sqrt(r / W));
  }
  const sorted = [...rms].sort((a, b) => a - b);
  const p90 = sorted[Math.floor(sorted.length * 0.9)] ?? 0;
  const p10 = sorted[Math.floor(sorted.length * 0.1)] ?? 0;
  const loud = 20 * Math.log10(p90 + 1e-6);
  const snr = loud - 20 * Math.log10(p10 + 1e-6);
  const gate = Math.max(0.004, p90 * 0.22);

  const d = new Float32Array(tMax + 1);
  const frames: (number | null)[] = rms.map((r, fi) => {
    const p = fi * H;
    if (r < gate) return null;
    for (let t = 1; t <= tMax; t++) {
      let s = 0;
      for (let i = 0; i < L; i++) {
        const v = x[p + i] - x[p + i + t];
        s += v * v;
      }
      d[t] = s;
    }
    let run = 0;
    let tau = -1;
    for (let t = 1; t <= tMax; t++) {
      run += d[t];
      d[t] = (d[t] * t) / (run || 1);
    }
    for (let t = tMin; t < tMax; t++) {
      if (d[t] < 0.15) {
        while (t + 1 < tMax && d[t + 1] < d[t]) t++;
        tau = t;
        break;
      }
    }
    if (tau < 0) return null;
    const a = d[tau - 1];
    const b = d[tau];
    const c = d[tau + 1];
    const sh = (a - c) / (2 * (a - 2 * b + c) || 1);
    const f = SR / (tau + (Number.isFinite(sh) ? clamp(sh, -1, 1) : 0));
    return 69 + 12 * Math.log2(f / 440);
  });
  let mids = frames.map((m, i) => {
    if (m == null) return null;
    const w = frames.slice(Math.max(0, i - 2), i + 3).filter((v): v is number => v != null).sort((a, b) => a - b);
    return w[Math.floor(w.length / 2)];
  });
  const voiced = mids.filter((m): m is number => m != null);
  const voicedSec = (voiced.length * H) / SR;

  const checks: VoiceCheck[] = [
    {label: dur < MIN_SEC ? `Mới ${Math.round(dur)} giây, cần ít nhất ${MIN_SEC} giây` : `Độ dài ${Math.round(dur)} giây`, ok: dur >= MIN_SEC},
    {label: clipFrac < 0.001 ? 'Không vỡ tiếng' : 'Bị vỡ tiếng: để điện thoại xa miệng hơn một chút', ok: clipFrac < 0.001},
    {label: loud > -30 ? 'Đủ to' : 'Hơi nhỏ: hát to hơn hoặc để gần hơn', ok: loud > -30},
    {label: snr >= 18 ? 'Ít ồn' : 'Hơi ồn: thử thu ở chỗ yên tĩnh hơn', ok: snr >= 18},
    {label: voicedSec >= 8 && voicedSec / Math.max(1, dur) >= 0.4 ? 'Đang hát' : 'Chưa nghe rõ tiếng hát: hát rõ, liền mạch hơn', ok: voicedSec >= 8 && voicedSec / Math.max(1, dur) >= 0.4},
  ];
  const firstBad = checks.find(c => !c.ok);
  if (voiced.length * H / SR < 6) return {profile: null, checks, error: firstBad?.label ?? 'Chưa nghe rõ tiếng hát.'};

  const med = [...voiced].sort((a, b) => a - b)[Math.floor(voiced.length / 2)];
  mids = mids.map(m => (m != null && Math.abs(m - med) <= 14 ? m : null));
  const vv = mids.filter((m): m is number => m != null).sort((a, b) => a - b);
  const pc = (q: number) => vv[Math.floor(q * (vv.length - 1))];
  const lo = pc(0.05);
  const hi = pc(0.95);
  const dev = vv.reduce((a, m) => a + Math.abs((m - Math.round(m)) * 100), 0) / vv.length;
  const acc = clamp(Math.round(100 - dev * 1.6), 35, 99);
  // Do sang: trong tam pho
  const re = new Float32Array(1024);
  const im = new Float32Array(1024);
  let cs = 0;
  let cn = 0;
  mids.forEach((m, fi) => {
    if (m == null || fi % 4) return;
    const p = fi * H;
    for (let i = 0; i < 1024; i++) {
      re[i] = (x[p + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 1023));
      im[i] = 0;
    }
    fft(re, im);
    let num = 0;
    let den = 0;
    for (let k = 1; k < 512; k++) {
      const mag = Math.hypot(re[k], im[k]);
      num += (mag * k * SR) / 1024;
      den += mag;
    }
    if (den) {
      cs += num / den;
      cn++;
    }
  });
  const cent = cn ? cs / cn : 1200;
  const bright = clamp((cent - 600) / 1800, 0, 1);
  const T = TYPES.find(t => med < t[0])!;
  const profile: VoiceProfile = {
    lo: Math.round(lo), hi: Math.round(hi), med, range: Math.round(hi - lo), type: T[1], typeEn: T[2],
    gender: med < 60 ? 'male' : 'female', bright, acc, contour: mids, dur,
  };
  return {profile, checks, error: firstBad ? firstBad.label : null};
}

export const timbreOf = (bright: number) => (bright > 0.66 ? 'Sáng, trong' : bright > 0.38 ? 'Ấm, cân bằng' : 'Trầm, dày');

/** Ve duong cao do len canvas (theo showProfile cua thiet ke). */
export function drawPitch(c: HTMLCanvasElement, p: VoiceProfile, nn: (m: number) => string) {
  const g = c.getContext('2d');
  if (!g) return;
  const W = c.width;
  const Hh = c.height;
  const lo = Math.floor(p.lo) - 4;
  const hi = Math.ceil(p.hi) + 4;
  const y = (m: number) => Hh - ((m - lo) / (hi - lo)) * Hh;
  g.clearRect(0, 0, W, Hh);
  g.fillStyle = 'rgba(255,198,61,.1)';
  g.fillRect(0, y(p.hi), W, y(p.lo) - y(p.hi));
  g.font = "20px 'Be Vietnam Pro',sans-serif";
  for (let m = lo; m <= hi; m++) {
    if (m % 12 === 0 || m === Math.round(p.med)) {
      g.strokeStyle = m === Math.round(p.med) ? 'rgba(240,80,110,.5)' : 'rgba(255,255,255,.15)';
      g.beginPath();
      g.moveTo(0, y(m));
      g.lineTo(W, y(m));
      g.stroke();
      g.fillStyle = 'rgba(255,255,255,.6)';
      g.fillText(nn(m), 6, y(m) - 4);
    }
  }
  const n = p.contour.length;
  g.strokeStyle = '#FFC63D';
  g.lineWidth = 3;
  g.beginPath();
  let pen = false;
  p.contour.forEach((m, i) => {
    if (m == null) {
      pen = false;
      return;
    }
    const X = (i / Math.max(1, n - 1)) * W;
    if (!pen) {
      g.moveTo(X, y(m));
      pen = true;
    } else g.lineTo(X, y(m));
  });
  g.stroke();
}

/** Ve song am (90 cot) len canvas, `data` 0..1. */
export function drawWave(c: HTMLCanvasElement, data?: number[]) {
  const g = c.getContext('2d');
  if (!g) return;
  g.clearRect(0, 0, c.width, c.height);
  const grad = g.createLinearGradient(0, 0, 0, c.height);
  grad.addColorStop(0, '#FFC63D');
  grad.addColorStop(1, '#F0506E');
  g.fillStyle = grad;
  const n = 90;
  const bw = c.width / n;
  for (let i = 0; i < n; i++) {
    const v = data ? (data[i] ?? 0.02) : 0.04;
    const h = Math.max(3, v * c.height * 0.9);
    g.fillRect(i * bw + bw * 0.2, (c.height - h) / 2, bw * 0.6, h);
  }
}

/** 90 muc am luong tu ban thu da giai ma (ve song am sau khi thu / tai tep). */
export function waveOf(buf: AudioBuffer): number[] {
  const ch = buf.getChannelData(0);
  const step = Math.max(1, Math.floor(ch.length / 90));
  return Array.from({length: 90}, (_, i) => {
    let r = 0;
    for (let j = i * step; j < Math.min(ch.length, (i + 1) * step); j++) r += ch[j] * ch[j];
    return Math.min(1, Math.sqrt(r / step) * 6);
  });
}
