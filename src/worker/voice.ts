// Nang luong giong tach (vocals.wav 16 kHz mono) de chinh moc Whisper.
// Whisper tra moc tung chu lien nhau (chu nay het la chu sau bat dau), nen chu dau cau "nuot" ca khoang lang truoc no:
// moc dau cau som 0,3-1s. O day tim cho giong that bat len (sau khoang lang hoac cho tut giua 2 tieng) de keo moc ve dung cho.

const FPS = 100;
/** Duoi muc to nhat quanh do (±3s) bao nhieu dB thi coi la khong hat. */
const QUIET_DB = 20;

type Env = {
  /** dB tung khung 10 ms, tru di muc to nhat quanh do (<= 0). */
  rel: Float32Array;
  /** Do bat len cua giong o tung khung (dB): muc ngay sau tru muc thap nhat 120 ms truoc. */
  rise: Float32Array;
};

/** align.ts chi import kieu nay (import type), de tools/*.ts chay bang node khong can bundler. */
export type Voice = Env & {
  onsets: (a: number, b: number, minRise?: number) => {t: number; rise: number}[];
  offset: (from: number, limit: number) => number;
  /** Giong dang im o thoi diem t (giay). */
  quiet: (t: number) => boolean;
};

/** Tu WAV 16-bit mono (header 44 byte, nhu toWhisperWav tra ve). */
export function voiceFromWav(wav: Uint8Array, rate = 16000): Voice {
  const n = Math.floor((wav.length - 44) / 2);
  const pcm = new Int16Array(n);
  const dv = new DataView(wav.buffer, wav.byteOffset + 44, n * 2);
  for (let i = 0; i < n; i++) pcm[i] = dv.getInt16(i * 2, true);
  return voiceFromPcm(pcm, rate);
}

export function voiceFromPcm(pcm: Int16Array, rate = 16000): Voice {
  const hop = Math.round(rate / FPS);
  const win = Math.round(rate * 0.025);
  const frames = Math.max(0, Math.floor((pcm.length - win) / hop));
  const db = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let s = 0;
    const a = f * hop;
    for (let k = 0; k < win; k++) {
      const v = pcm[a + k] / 32768;
      s += v * v;
    }
    db[f] = 10 * Math.log10(s / win + 1e-10);
  }
  // Lam muot 30 ms
  const sm = new Float32Array(frames);
  for (let f = 0; f < frames; f++) sm[f] = (db[Math.max(0, f - 1)] + db[f] + db[Math.min(frames - 1, f + 1)]) / 3;
  // Muc to nhat trong ±3s (theo khoi 1s cho nhanh)
  const blk = FPS;
  const nb = Math.ceil(frames / blk);
  const bmax = new Float32Array(nb).fill(-200);
  for (let f = 0; f < frames; f++) bmax[Math.floor(f / blk)] = Math.max(bmax[Math.floor(f / blk)], sm[f]);
  const rel = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const b = Math.floor(f / blk);
    let top = -200;
    for (let j = Math.max(0, b - 3); j <= Math.min(nb - 1, b + 3); j++) top = Math.max(top, bmax[j]);
    rel[f] = sm[f] - top;
  }
  const rise = new Float32Array(frames);
  for (let f = 12; f + 4 < frames; f++) {
    let lo = 0;
    for (let k = f - 12; k <= f; k++) lo = Math.min(lo, rel[k]);
    const after = (rel[f + 1] + rel[f + 2] + rel[f + 3] + rel[f + 4]) / 4;
    rise[f] = after - lo;
  }
  const v: Env = {rel, rise};
  return {...v, onsets: (a, b, minRise) => onsets(v, a, b, minRise), offset: (from, limit) => offset(v, from, limit), quiet: t => quiet(v, t)};
}

/** Cac diem giong bat len trong [a, b] giay: dinh cuc bo cua `rise`, du manh va ngay sau do dang hat. */
function onsets(v: Env, a: number, b: number, minRise = 6): {t: number; rise: number}[] {
  const out: {t: number; rise: number}[] = [];
  const fa = Math.max(5, Math.floor(a * FPS));
  const fb = Math.min(v.rise.length - 5, Math.ceil(b * FPS));
  for (let f = fa; f <= fb; f++) {
    const r = v.rise[f];
    if (r < minRise || v.rel[f + 3] < -QUIET_DB) continue;
    let peak = true;
    for (let k = f - 5; k <= f + 5 && peak; k++) if (k !== f && (v.rise[k] > r || (v.rise[k] === r && k < f))) peak = false;
    if (!peak) continue;
    // Moc la cho bat dau tang: lui ve khung thap nhat ngay truoc dinh
    let g = f;
    while (g > f - 6 && v.rel[g - 1] < v.rel[g]) g--;
    out.push({t: g / FPS, rise: r});
  }
  return out;
}

function quiet(v: Env, t: number) {
  const f = Math.round(t * FPS);
  return f >= 0 && f < v.rel.length && v.rel[f] < -QUIET_DB;
}

/** Cho giong tat (im it nhat 150 ms) dau tien sau `from`, khong qua `limit`. */
function offset(v: Env, from: number, limit: number): number {
  const fa = Math.max(0, Math.round(from * FPS));
  const fb = Math.min(v.rel.length - 1, Math.round(limit * FPS));
  let quiet = 0;
  for (let f = fa; f <= fb; f++) {
    if (v.rel[f] < -QUIET_DB) {
      if (++quiet >= 15) return (f - quiet + 1) / FPS;
    } else quiet = 0;
  }
  return limit;
}
