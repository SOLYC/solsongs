// Gom beat (moi cau hat 1 beat) thanh SQ theo CAM: lien tuc, phu het bai, moi SQ 5-15s.
// Khong import gi de chay duoc bang node (tools/sq_check.ts).

/** SQ 5-15s theo CAM (uu tien 5-15s cho dien xuat phuc tap). */
export const SQ_MIN = 5;
export const SQ_MAX = 15;

/** Nhom beat [dau, cuoi] AI tra ve: phai lien tuc, phu het, moi SQ <= 15s (tru beat le dai). Sai thi false. */
export function checkGroups(groups: [number, number][], beats: {start: number; end: number}[]): boolean {
  let next = 0;
  for (const [a, b] of groups) {
    if (a !== next || b < a || b >= beats.length) return false;
    if (b > a && beats[b].end - beats[a].start > SQ_MAX + 0.5) return false;
    next = b + 1;
  }
  return next === beats.length;
}

/** Gom beat du phong khi AI chia sai: cong don toi >= 5s, khong vuot 15s, uu tien cat o doi section. */
export function greedyGroups(beats: {start: number; end: number; section: string}[]): [number, number][] {
  const out: [number, number][] = [];
  let a = 0;
  for (let i = 0; i < beats.length; i++) {
    const len = beats[i].end - beats[a].start;
    const nxt = beats[i + 1];
    const wouldExceed = nxt && nxt.end - beats[a].start > SQ_MAX;
    const sectionBreak = nxt && nxt.section !== beats[i].section && len >= SQ_MIN;
    if (!nxt || wouldExceed || sectionBreak || len >= SQ_MAX - 2) {
      out.push([a, i]);
      a = i + 1;
    }
  }
  // SQ cuoi qua ngan: gop vao SQ truoc neu khong vuot 15s
  const last = out[out.length - 1];
  const prev = out[out.length - 2];
  if (prev && beats[last[1]].end - beats[last[0]].start < SQ_MIN && beats[last[1]].end - beats[prev[0]].start <= SQ_MAX) {
    prev[1] = last[1];
    out.pop();
  }
  return out;
}

