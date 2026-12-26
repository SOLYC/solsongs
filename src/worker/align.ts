// Moc thoi gian tung cau hat: Whisper (OpenAI) nghe ban thu kem loi lam goi y, roi can ket qua vao loi co san.
// Whisper hay bia chu o doan nhac khong loi, nen chi lay moc cua nhung tu khop voi loi va noi suy phan con lai.
// Chia canh MV (ban Pro) theo moc do: moi canh 4-15s, vua voi clip Seedance.
import type {Voice} from './voice';

export type TimedWord = {word: string; start: number; end: number};
export type LyricLine = {section: string; text: string; chorus: boolean};
/** `words`: moc tung chu (theo `text.split(/\s+/)`), chi co o cau do duoc. Thieu thi timing.ts chia theo do dai chu. */
export type TimedLine = LyricLine & {start: number; end: number; measured: boolean; words?: {start: number; end: number}[]};

const SEC_PER_SYLLABLE = 0.42;
const MIN_MATCH_RATIO = 0.35;
/** Hat nhanh nhat (giay moi chu). Khoang trong khong du giong cho muc nay thi cau do khong duoc hat. */
const FASTEST = 0.12;

/** Chu thuong, bo dau cau va ky hieu la (Whisper hay chen ky hieu nhac). */
const norm = (w: string) => w.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '');
/** Bo dau thanh va dau chu de so khop long hon (Whisper hay nghe nham dau). */
const bare = (w: string) => w.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');

/**
 * Can loi vao cac tu Whisper nghe duoc (quy hoach dong, giu dung thu tu).
 * Tra null neu khop qua it (khi do dung moc uoc luong).
 * Co giong tach (`voice`): bo cac chu Whisper bia ra o doan khong co giong, va bo khoi ket qua nhung cau
 * khong duoc hat (Suno hay bo han 1 doan cua bai), nen so cau tra ve co the it hon `lines`.
 */
export function alignLyrics(lines: LyricLine[], words: TimedWord[], duration: number, voice?: Voice): TimedLine[] | null {
  // k: thu tu trong cac tu co chu; r: thu tu trong text.split(/\s+/) (de tra moc tung chu)
  const lyr = lines.flatMap((l, li) =>
    rawWords(l.text)
      .map((w, r) => ({li, r, n: norm(w)}))
      .filter(t => t.n)
      .map((t, k) => ({...t, k, b: bare(t.n)})),
  );
  // `start` cat con 1,2s de dau cau khong nuot khoang lang; `raw` la moc goc, dung cho chu ngan dai trong cau
  const heard = realWords(words)
    .map(w => ({n: norm(w.word), start: Math.max(w.start, w.end - 1.2), end: w.end, raw: w.start, loose: w.loose}))
    .filter(w => w.n && (!voice || voice.sung(w.start - 0.3, w.end + 0.3) > 0.05))
    .map(w => ({...w, b: bare(w.n)}));
  if (!lyr.length || !heard.length) return null;

  const n = lyr.length;
  const m = heard.length;
  const score = (i: number, j: number) => (lyr[i].n === heard[j].n ? 2 : lyr[i].b === heard[j].b ? 1 : 0);
  const dp = Array.from({length: n + 1}, () => new Float32Array(m + 1));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const s = score(i - 1, j - 1);
      dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1], s ? dp[i - 1][j - 1] + s : 0);
    }
  }
  // Truy vet: tu loi thu i khop tu nghe duoc thu j
  const match = new Array<number>(n).fill(-1);
  for (let i = n, j = m; i > 0 && j > 0; ) {
    const s = score(i - 1, j - 1);
    if (s && dp[i][j] === dp[i - 1][j - 1] + s) {
      match[i - 1] = j - 1;
      i--;
      j--;
    } else if (dp[i - 1][j] >= dp[i][j - 1]) i--;
    else j--;
  }

  // Moc tung cau tu cac tu da khop. Can it nhat 2 tu va 30% so tu cua cau de tranh khop nham tu pho bien.
  const hitsOf: Hit[][] = [];
  const out: (TimedLine | null)[] = lines.map((l, li) => {
    const toks = lyr.filter(t => t.li === li);
    const hits = together(toks.filter(t => match[lyr.indexOf(t)] >= 0), t => heard[match[lyr.indexOf(t)]].start);
    hitsOf[li] = hits.map(t => ({r: t.r, w: heard[match[lyr.indexOf(t)]]}));
    if (hits.length < Math.max(2, Math.ceil(toks.length * 0.3))) return null;
    const first = hits[0];
    const last = hits[hits.length - 1];
    const start = heard[match[lyr.indexOf(first)]].start - first.k * SEC_PER_SYLLABLE;
    const end = heard[match[lyr.indexOf(last)]].end + (toks.length - 1 - last.k) * SEC_PER_SYLLABLE;
    return {...l, start: Math.max(0, start), end: Math.min(duration, end), measured: true};
  });
  // Bo cau di nguoc thu tu thoi gian
  let prev = -1;
  for (let i = 0; i < out.length; i++) {
    const o = out[i];
    if (!o) continue;
    if (o.start < prev) out[i] = null;
    else prev = o.start;
  }
  // Moc tung chu cua cau do duoc; co giong tach thi chinh theo cho giong bat len
  for (let i = 0; i < out.length; i++) {
    const o = out[i];
    if (!o) continue;
    let next = duration;
    for (let j = i + 1; j < out.length; j++) if (out[j]) {
      next = out[j]!.start;
      break;
    }
    out[i] = wordTimes(o, hitsOf[i], Math.min(duration, next), voice);
  }
  // Chinh xong co the dich moc: giu thu tu va khong de cau truoc chong len cau sau
  let last: TimedLine | null = null;
  for (let i = 0; i < out.length; i++) {
    const o = out[i];
    if (!o) continue;
    if (last && o.start < last.start + 0.2) {
      out[i] = null;
      continue;
    }
    if (last && last.end > o.start) clipEnd(last, o.start);
    last = o;
  }
  const measured = out.filter(Boolean).length;
  if (measured / lines.length < MIN_MATCH_RATIO) return null;
  if (!voice) return fillGaps(lines, out, duration);
  const sung = sungLines(lines, out, duration, voice);
  return fillGaps(sung.map(i => lines[i]), sung.map(i => out[i]), duration);
}

type Heard = {start: number; end: number; raw: number; loose: boolean};
type Hit = {r: number; w: Heard};

/**
 * Bo chuoi chu Whisper bia (tu 3 chu lien nhau dai 0 giay, hay gap o cuoi bai).
 * Chu le dai 0 giay la chu that nhung moc khong tin duoc: noi ra tu het chu truoc (toi da 1,5s), danh dau `loose`.
 */
function realWords(words: TimedWord[]): (TimedWord & {loose: boolean})[] {
  const zero = words.map(w => w.end - w.start < 0.03);
  return words.flatMap((w, i): (TimedWord & {loose: boolean})[] => {
    if (!zero[i]) return [{...w, loose: false}];
    let a = i;
    let b = i;
    while (zero[a - 1]) a--;
    while (zero[b + 1]) b++;
    if (b - a >= 2) return [];
    return [{...w, start: Math.min(w.start, Math.max(words[a - 1]?.end ?? 0, w.start - 1.5)), loose: true}];
  });
}

/** Cac chu khop cua 1 cau phai nam gan nhau; co khoang ho qua dai thi chi giu phia nhieu chu hon. */
function together<T extends {r: number}>(hits: T[], at: (t: T) => number): T[] {
  for (let i = 1; i < hits.length; i++) {
    if (at(hits[i]) - at(hits[i - 1]) <= 4 + 1.5 * (hits[i].r - hits[i - 1].r)) continue;
    const rest = together(hits.slice(i), at);
    return i >= rest.length ? hits.slice(0, i) : rest;
  }
  return hits;
}

/** Thu tu cac cau co hat: cau do duoc, va cau chua do duoc ma khoang trong quanh no con du giong. */
function sungLines(lines: LyricLine[], out: (TimedLine | null)[], duration: number, voice: Voice): number[] {
  const keep: number[] = [];
  let from = 0;
  for (let i = 0; i < lines.length; ) {
    if (out[i]) {
      keep.push(i);
      from = out[i]!.end;
      i++;
      continue;
    }
    let j = i;
    let syl = 0;
    while (j < lines.length && !out[j]) syl += rawWords(lines[j++].text).length;
    const to = j < lines.length ? out[j]!.start : duration;
    if (voice.sung(from, to) >= syl * FASTEST) for (let k = i; k < j; k++) keep.push(k);
    i = j;
  }
  return keep;
}

/** Hai chu hat cach nhau it nhat bay nhieu giay. */
const MIN_WORD = 0.12;
/** Phat khi 1 chu khong bat duoc vao cho giong bat len nao (giay). */
const NO_SNAP = 0.3;

/** Cho bat len xa moc Whisper hon 0,4s phai manh tung nay (dB) moi tinh la dau chu. */
const FAR_RISE = 7;

/**
 * Chinh starts[1..] (starts[0] da chot) vao cac moc `on` tang dan. `until`: het khoang Whisper gan cho chu do.
 * Chu truoc ngan dai thi Whisper hay bao chu sau som ca giay, nen cho bat len manh nam trong khoang cua chu van duoc chon.
 */
function snapWords(starts: number[], on: {t: number; rise: number}[], silent: boolean[], until: number[], raw: number[]) {
  const cands = on.map(c => c.t);
  const n = starts.length;
  const m = cands.length;
  if (n < 2) return;
  // Moi chu: lua chon 0..m-1 = cands[j], m = giu moc Whisper. cost[r][j], from[r][j]
  const opt = (r: number, j: number) => (j === m ? starts[r] : cands[j]);
  const own = (r: number, j: number) => {
    if (j === m) return silent[r] ? 1 : NO_SNAP;
    const d = cands[j] - (starts[r] + 0.08);
    if (d < -0.3) return Infinity;
    // Gan: cang lech cang dat, cho bat len yeu thi bot tin
    const near = d <= 0.4 ? Math.abs(d) + 0.15 * Math.max(0, 1 - on[j].rise / 12) : silent[r] && d <= 1.2 ? d : Infinity;
    // Manh va nam trong khoang cua chu: re hon giu moc Whisper du o xa, nhung thua moi cho bat len ro o gan
    const strong = on[j].rise >= FAR_RISE && d > 0 && cands[j] < until[r] ? NO_SNAP - 0.02 + 0.01 * Math.min(1, d) - 0.1 * Math.min(1, (on[j].rise - FAR_RISE) / 15) : Infinity;
    return Math.min(near, strong);
  };
  let cost = new Array<number>(m + 1).fill(Infinity);
  const from: number[][] = [];
  for (let j = 0; j <= m; j++) if (opt(1, j) >= starts[0] + MIN_WORD || j === m) cost[j] = own(1, j);
  from.push(new Array(m + 1).fill(-1));
  for (let r = 2; r < n; r++) {
    const nc = new Array<number>(m + 1).fill(Infinity);
    const fr = new Array<number>(m + 1).fill(-1);
    for (let j = 0; j <= m; j++) {
      const c = own(r, j);
      if (c === Infinity) continue;
      for (let i = 0; i <= m; i++) {
        if (cost[i] === Infinity) continue;
        if (j < m && i < m && j <= i) continue;
        if (opt(r, j) < opt(r - 1, i) + MIN_WORD && j < m) continue;
        if (cost[i] + c < nc[j]) [nc[j], fr[j]] = [cost[i] + c, i];
      }
    }
    cost = nc;
    from.push(fr);
  }
  let j = cost.indexOf(Math.min(...cost));
  const pick = new Array<number>(n).fill(m);
  for (let r = n - 1; r >= 1 && j >= 0; r--) {
    pick[r] = j;
    j = from[r - 1][j];
  }
  for (let r = 1; r < n; r++) {
    // Bat xa moc Whisper thi hay trung nguyen am: lui ve phu am dau ngay truoc no
    let p = pick[r];
    while (p > 0 && p < m && cands[p] > raw[r] + 0.25 && cands[p] - cands[p - 1] <= 0.2 && on[p - 1].rise >= 6 && cands[p - 1] >= Math.max(raw[r], starts[r - 1] + MIN_WORD)) p--;
    starts[r] = Math.max(opt(r, p), starts[r - 1] + MIN_WORD);
  }
}

const rawWords = (text: string) => text.split(/\s+/).filter(Boolean);

function clipEnd(l: TimedLine, t: number) {
  l.end = Math.max(l.start + 0.1, t);
  if (!l.words) return;
  for (const w of l.words) {
    w.start = Math.min(w.start, l.end - 0.05);
    w.end = Math.min(w.end, l.end);
  }
}

/**
 * Moc tung chu trong 1 cau tu cac chu Whisper khop duoc, noi suy chu con lai.
 * Co giong tach (`voice`): dau cau keo ve cho giong bat len trong chu dau (Whisper thuong som 0,3-1s),
 * moi chu bat vao cho giong bat len gan nhat, chu cuoi keo toi luc giong tat.
 */
function wordTimes(l: TimedLine, hits: Hit[], next: number, voice?: Voice): TimedLine {
  const n = rawWords(l.text).length;
  if (!n || !hits.length) return l;
  const prior = new Array<number>(n).fill(NaN);
  // Chu trong cau: moc goc cua Whisper; nua dau chu im roi moi bat len thi lay cho bat len
  hits.forEach((h, i) => (prior[h.r] = i && voice ? voice.wake(h.w.raw, h.w.end) ?? h.w.raw : h.w.start));
  // Nhip hat trong cau (giay moi chu) tu cac chu khop
  const a = hits[0];
  const z = hits[hits.length - 1];
  const pace = z.r > a.r ? Math.min(0.8, Math.max(0.15, (prior[z.r] - a.w.start) / (z.r - a.r))) : SEC_PER_SYLLABLE;
  for (let r = 0; r < a.r; r++) prior[r] = a.w.start - (a.r - r) * pace;
  for (let r = z.r + 1; r < n; r++) prior[r] = prior[z.r] + (r - z.r) * pace;
  for (let r = a.r + 1; r < z.r; r++) {
    if (!Number.isNaN(prior[r])) continue;
    let q = r + 1;
    while (Number.isNaN(prior[q])) q++;
    const p = r - 1;
    prior[r] = prior[p] + (prior[q] - prior[p]) / (q - p);
  }
  for (let r = 1; r < n; r++) prior[r] = Math.max(prior[r], prior[r - 1] + 0.05);
  const starts = prior.slice();
  let lastEnd = z.w.end + (n - 1 - z.r) * pace;

  if (voice) {
    // Dau cau: cho giong bat len manh trong chu dau (lay cho som nhat dat 70% muc manh nhat)
    const loose = a.r === 0 && a.w.loose;
    const w0 = loose ? {start: a.w.raw, end: a.w.end} : a.r === 0 ? a.w : {start: prior[0], end: prior[0] + pace};
    const lo = Math.max(0, w0.start - (loose ? 0 : 0.25));
    const hi = Math.max(w0.start + 0.3, Math.min(w0.end - 0.05, w0.start + 1.5));
    const to = Math.min(hi, next - 0.1);
    let c0 = voice.onsets(lo, to, 8);
    if (!c0.length) c0 = voice.onsets(lo, to, 5);
    if (c0.length) {
      const top = Math.max(...c0.map(c => c.rise));
      const pick = c0.find(c => c.rise >= (loose ? 1 : 0.7) * top)!;
      const shift = pick.t - starts[0];
      starts[0] = pick.t;
      // Cac chu doan truoc chu khop dau tien dich theo
      for (let r = 1; r < a.r; r++) starts[r] += shift;
    }
    // Cac chu sau: moi chu bat vao 1 cho giong bat len gan moc Whisper (Whisper hay som mot chut), giu thu tu.
    // Quy hoach dong: chon cho bat len cho tung chu (hoac giu moc Whisper) sao cho tong do lech nho nhat.
    // Chu Whisper dat vao cho giong dang im thi bat buoc phai doi toi cho giong bat len sau do.
    const cands = voice.changes(starts[0] + MIN_WORD, Math.min(next - 0.05, prior[n - 1] + 1.5));
    const until = starts.slice();
    const raw = starts.slice();
    for (const h of hits) [until[h.r], raw[h.r]] = [h.w.end - 0.15, h.w.raw];
    snapWords(starts, cands, starts.map(t => voice.quiet(t)), until, raw);
    // Chu cuoi keo toi luc giong tat (khong qua cau sau, toi da 3s)
    lastEnd = voice.offset(starts[n - 1] + 0.15, Math.min(next - 0.05, starts[n - 1] + 3));
  }
  lastEnd = Math.min(next, Math.max(lastEnd, starts[n - 1] + 0.1));
  for (let r = 0; r < n; r++) starts[r] = Math.max(0, starts[r]);
  const words = starts.map((s, r) => ({start: s, end: r + 1 < n ? starts[r + 1] : lastEnd}));
  return {...l, start: Math.max(0, starts[0]), end: lastEnd, words};
}

/**
 * Noi suy cac cau chua co moc. Do nhip hat that (giay moi chu, tu cac cau lien tiep da do).
 * Neu khoang trong dai hon nhieu so voi can (thuong co doan nhac dao), dat cac cau sat truoc cau da do ke tiep.
 */
function fillGaps(lines: LyricLine[], out: (TimedLine | null)[], duration: number): TimedLine[] {
  const syl = (i: number) => Math.max(3, lines[i].text.split(/\s+/).length);
  const paces: number[] = [];
  for (let i = 0; i + 1 < out.length; i++) {
    const a = out[i];
    const b = out[i + 1];
    if (a && b) paces.push((b.start - a.start) / syl(i));
  }
  paces.sort((x, y) => x - y);
  const pace = paces.length ? Math.min(2, Math.max(0.5, paces[Math.floor(paces.length / 2)])) : SEC_PER_SYLLABLE * 1.6;
  const res: TimedLine[] = [];
  let i = 0;
  while (i < lines.length) {
    if (out[i]) {
      res.push(out[i]!);
      i++;
      continue;
    }
    let j = i;
    while (j < lines.length && !out[j]) j++;
    const from = i > 0 ? res[i - 1].end : null;
    const to = j < lines.length ? out[j]!.start : null;
    const syls = Array.from({length: j - i}, (_, k) => syl(i + k));
    const total = syls.reduce((x, y) => x + y, 0);
    let a: number;
    let b: number;
    const need = total * pace;
    if (from !== null && to !== null) [a, b] = [to - from > need * 1.3 ? to - need : from, Math.max(from, to)];
    else if (to !== null) [a, b] = [Math.max(0, to - need), to];
    else [a, b] = [from!, Math.min(duration, from! + need)];
    let t = a;
    for (let k = 0; k < syls.length; k++) {
      const len = ((b - a) * syls[k]) / total;
      res.push({...lines[i + k], start: t, end: t + len, measured: false});
      t += len;
    }
    i = j;
  }
  return res;
}

/** Moc uoc luong khi khong do duoc: giong hat chiem 8%..94% bai, chia theo so tu (giong planScenes). */
export function estimateLines(lines: LyricLine[], duration: number): TimedLine[] {
  const a = duration * 0.08;
  const b = duration * 0.94;
  const w = lines.map(l => Math.max(3, l.text.split(/\s+/).length));
  const total = w.reduce((x, y) => x + y, 0);
  let t = a;
  return lines.map((l, i) => {
    const len = ((b - a) * w[i]) / total;
    const r = {...l, start: t, end: t + len, measured: false};
    t += len;
    return r;
  });
}

export type Shot = {
  start: number;
  end: number;
  section: string;
  lines: string[];
  lineTimes: [number, number][];
  chorus: boolean;
};

const MIN_SHOT = 4;
const MAX_SHOT = 15;
const SPLIT_SHOT = 12;

/** Chia bai thanh canh theo moc cau hat: moi cau 1 canh, doan nhac dai thanh canh rieng, canh qua ngan gop voi canh sau. */
export function planShots(lines: TimedLine[], duration: number): Shot[] {
  const segs: Shot[] = [];
  const pushGap = (a: number, b: number, section: string) => {
    if (b - a > 0.05) segs.push({start: a, end: b, section, lines: [], lineTimes: [], chorus: false});
  };
  pushGap(0, lines[0]?.start ?? duration, 'Mở đầu');
  lines.forEach((l, i) => {
    const next = lines[i + 1];
    const stop = next ? next.start : duration;
    // Khoang lang ngan sau cau thuoc ve cau do; dai hon 4s thi thanh canh nhac dao rieng
    const hold = stop - l.end <= MIN_SHOT ? stop : Math.min(stop, l.end + 1);
    segs.push({start: l.start, end: hold, section: l.section, lines: [l.text], lineTimes: [[l.start, l.end]], chorus: l.chorus});
    if (hold < stop) pushGap(hold, stop, next ? 'Nhạc dạo' : 'Kết');
  });

  // Gop canh ngan hon 4s vao canh sau (hoac canh truoc neu la canh cuoi)
  const merged: Shot[] = [];
  for (const s of segs) {
    const last = merged[merged.length - 1];
    if (last && last.end - last.start < MIN_SHOT && s.end - last.start <= MAX_SHOT) {
      last.end = s.end;
      last.lines.push(...s.lines);
      last.lineTimes.push(...s.lineTimes);
      last.chorus ||= s.chorus;
      if (!last.lines.length || last.section === 'Mở đầu') last.section = s.lines.length ? s.section : last.section;
    } else merged.push({...s, lines: [...s.lines], lineTimes: [...s.lineTimes]});
  }
  const tail = merged[merged.length - 1];
  if (merged.length > 1 && tail.end - tail.start < MIN_SHOT) {
    const prevShot = merged[merged.length - 2];
    prevShot.end = tail.end;
    prevShot.lines.push(...tail.lines);
    prevShot.lineTimes.push(...tail.lineTimes);
    merged.pop();
  }

  // Tach canh dai hon 15s thanh cac doan bang nhau ~12s
  const out: Shot[] = [];
  for (const s of merged) {
    const len = s.end - s.start;
    if (len <= MAX_SHOT) {
      out.push(s);
      continue;
    }
    const k = Math.ceil(len / SPLIT_SHOT);
    for (let p = 0; p < k; p++) {
      const a = s.start + (len * p) / k;
      const b = s.start + (len * (p + 1)) / k;
      const inside = s.lineTimes.map((lt, idx) => ({lt, text: s.lines[idx]})).filter(x => x.lt[0] >= a - 0.01 && x.lt[0] < b);
      out.push({...s, start: a, end: b, lines: inside.map(x => x.text), lineTimes: inside.map(x => x.lt)});
    }
  }
  return out;
}
