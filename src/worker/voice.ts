// Nang luong giong tach (vocals.wav 16 kHz mono) de chinh moc Whisper.
// Whisper tra moc tung chu lien nhau (chu nay het la chu sau bat dau), nen chu dau cau "nuot" ca khoang lang truoc no:
// moc dau cau som 0,3-1s. O day tim cho giong that bat len (sau khoang lang hoac cho tut giua 2 tieng) de keo moc ve dung cho.

const FPS = 100;
/** Duoi muc to nhat quanh do (±3s) bao nhieu dB thi coi la khong hat. */
const QUIET_DB = 20;
/** Duoi muc hat to cua ca bai bao nhieu dB thi coi la khong co giong (rel chi so voi ±3s nen doan nhac dao dai cung "to"). */
const SILENT_DB = 32;
/** Whisper bia chu khi gap doan im dai: cat rieng tung doan co giong, moi doan toi da bay nhieu giay. */
const PIECE_SEC = 28;

type Env = {
  /** dB tung khung 10 ms, tru di muc to nhat quanh do (<= 0). */
  rel: Float32Array;
  /** Do bat len cua giong o tung khung (dB): muc ngay sau tru muc thap nhat 120 ms truoc. */
  rise: Float32Array;
};

/** align.ts chi import kieu nay (import type), de tools/*.ts chay bang node khong can bundler. */
export type Voice = Env & {
  onsets: (a: number, b: number, minRise?: number) => {t: number; rise: number}[];
  /** Nhu `onsets`, them cho doi am sac (hat lien hoi, sang chu moi ma tieng khong to len). `rise` cong ca hai. */
  changes: (a: number, b: number) => {t: number; rise: number}[];
  offset: (from: number, limit: number) => number;
  /** So giay co giong hat that trong [a, b], so voi muc to cua ca bai. */
  sung: (a: number, b: number) => number;
  /** Cac doan co giong [dau, cuoi] (giay), bo doan im. */
  pieces: () => [number, number][];
  /** Chu nam trong [a, b] ma phan dau gan nhu im: cho giong bat len manh. Khong co thi null. */
  wake: (a: number, b: number) => number | null;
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
  const {v, sm} = envelope(pcm, rate);
  // Bot am tram de lo am sac: doi phu am/nguyen am giua tieng ngan thi phan cao doi manh du am luong giu nguyen
  const high = new Int16Array(pcm.length);
  for (let i = 1; i < pcm.length; i++) high[i] = Math.max(-32768, Math.min(32767, 2 * (pcm[i] - 0.97 * pcm[i - 1])));
  const bright = envelope(high, rate).v;
  const frames = sm.length;
  // Muc to cua ca bai: khung thu 95% (it bi anh huong boi 1 tieng qua to)
  const floor = (Float32Array.from(sm).sort()[Math.floor(frames * 0.95)] ?? 0) - SILENT_DB;
  // cum[f]: so khung co giong truoc khung f
  const cum = new Uint32Array(frames + 1);
  for (let f = 0; f < frames; f++) cum[f + 1] = cum[f] + (sm[f] > floor ? 1 : 0);
  const at = (t: number) => cum[Math.max(0, Math.min(frames, Math.round(t * FPS)))];
  const sung = (a: number, b: number) => Math.max(0, at(b) - at(a)) / FPS;
  return {
    ...v, sung,
    pieces: () => pieces(sm, floor),
    onsets: (a, b, minRise) => onsets(v, a, b, minRise),
    changes: (a, b) => changes(v, bright, a, b),
    offset: (from, limit) => offset(v, from, limit),
    wake: (a, b) => wake(v, a, b),
    quiet: t => quiet(v, t),
  };
}

function envelope(pcm: Int16Array, rate: number): {v: Env; sm: Float32Array} {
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
  return {v: {rel, rise}, sm};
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

function changes(v: Env, bright: Env, a: number, b: number): {t: number; rise: number}[] {
  const all = [...onsets(v, a, b, 5), ...onsets(bright, a, b, 5).filter(o => !quiet(v, o.t + 0.03))].sort((x, y) => x.t - y.t);
  const out: {t: number; rise: number}[] = [];
  for (const o of all) {
    const last = out[out.length - 1];
    if (last && o.t - last.t <= 0.06) last.rise += o.rise;
    else out.push({...o});
  }
  return out;
}

function wake(v: Env, a: number, b: number): number | null {
  const mean = (x: number, y: number) => {
    let s = 0;
    let n = 0;
    for (let f = Math.max(0, Math.round(x * FPS)); f < Math.min(v.rel.length, Math.round(y * FPS)); f++, n++) s += 10 ** (v.rel[f] / 10);
    return 10 * Math.log10(s / Math.max(1, n) + 1e-10);
  };
  const on = onsets(v, a + 0.3, b - 0.1, 15);
  const top = Math.max(...on.map(o => o.rise));
  const hit = on.find(o => o.rise >= 0.8 * top);
  return hit && mean(hit.t + 0.03, Math.min(b, hit.t + 0.3)) - mean(a + 0.1, hit.t) >= 12 ? hit.t : null;
}

function pieces(sm: Float32Array, floor: number): [number, number][] {
  const n = sm.length;
  const out: [number, number][] = [];
  // Doan co giong, noi cac cho nghi duoi 2s
  for (let f = 0; f < n; f++) {
    if (sm[f] <= floor) continue;
    const last = out[out.length - 1];
    if (last && f - last[1] < 2 * FPS) last[1] = f + 1;
    else out.push([f, f + 1]);
  }
  const max = PIECE_SEC * FPS;
  const cut: [number, number][] = [];
  for (const [a, b] of out) {
    if (b - a < 0.3 * FPS) continue;
    let from = a;
    // Doan dai: cat o cho nho tieng nhat (trung binh 200 ms) trong nua sau
    while (b - from > max) {
      let best = from + max;
      let low = Infinity;
      for (let f = from + max / 2; f < from + max; f += 5) {
        let s = 0;
        for (let k = -10; k < 10; k++) s += sm[f + k];
        if (s < low) [low, best] = [s, f];
      }
      cut.push([from, best]);
      from = best;
    }
    cut.push([from, b]);
  }
  // Chua 0,3s hai dau, khong lan sang doan ben canh
  return cut.map(([a, b], i) => [
    Math.max(i ? cut[i - 1][1] : 0, a - 0.3 * FPS) / FPS,
    Math.min(i + 1 < cut.length ? cut[i + 1][0] : n, b + 0.3 * FPS) / FPS,
  ]);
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
