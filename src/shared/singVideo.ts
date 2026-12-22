// "Video ban hat": khach tai 1 anh chan dung, AI quay nguoi trong anh hat bai nay trong phong thu (3 goc may).
// Kieu du lieu va cach chon doan hat, cho doi goc may. Dung chung cho trinh duyet va may chu.
import {OCCASIONS} from './catalog';

export const SING_MAX_SEC = 120;
export const SING_MIN_SEC = 20;
/** Moi doan gui di quay toi da chung nay giay (model nhan toi da 45). */
export const SING_SEG_MAX = 44;
const SEG_MIN = 4;
/** Tong so lan ve nhan vat (1 lan dau + 2 lan ve lai), so lan quay lai mot goc. */
export const SING_DRAWS = 3;
export const SING_RESHOOTS = 1;
export const SING_PHOTOS_MAX = 12;
export const SING_PHOTO_BYTES = 4 * 1024 * 1024;

export const STUDIOS = Object.keys(OCCASIONS);
const SHORT: Record<string, string> = {ky_niem: 'Kỷ niệm', ngay_cua_me: 'Ngày của Mẹ', khong_ly_do: 'Mọi dịp'};
export const studioLabel = (k: string) => SHORT[k] ?? OCCASIONS[k] ?? k;
export const CAMERAS = ['Chính diện', 'Nghiêng trái', 'Cận mặt'] as const;

export type SingStage = 'timing' | 'prep' | 'shoot' | 'join' | 'save' | 'ready' | 'failed';
export type SingView = {
  photoUrl: string | null;
  sheet: {status: 'drawing' | 'ready' | 'failed'; url: string | null} | null;
  drawsLeft: number;
  studio: string;
  range: {start: number; end: number} | null;
  shoot: {stage: SingStage; cams: ('wait' | 'run' | 'done')[]; retrying: boolean; startedAt: number; error: string | null} | null;
  video: {url: string; downloadUrl: string; dur: number; size: number} | null;
  reshootsLeft: number;
  onShare: boolean;
  /** Da xoa sau khi quay: khong quay lai duoc nua. */
  deleted: boolean;
};

type Line = {start: number; end: number};
const r2 = (x: number) => Math.round(x * 100) / 100;

/** Doan hat tinh tu `from` (mac dinh: ngay truoc cau hat dau), toi da 2 phut, ket thuc sau mot cau hat tron ven. */
export function planRange(lines: Line[], dur: number, from?: number): {start: number; end: number} {
  const last = Math.max(0, dur - Math.min(SING_MIN_SEC, dur));
  const start = Math.min(last, Math.max(0, from ?? (lines[0]?.start ?? 0) - 1.5));
  if (dur - start <= SING_MAX_SEC) return {start: r2(start), end: r2(dur)};
  const limit = start + SING_MAX_SEC;
  let end = limit;
  for (let i = lines.length - 1; i >= 0; i--) {
    const next = lines[i + 1]?.start ?? dur;
    const e = Math.min(lines[i].end + Math.min(1.5, Math.max(0, next - lines[i].end) / 2), limit);
    if (lines[i].end <= limit && e - start >= SING_MAX_SEC * 0.6) {
      end = e;
      break;
    }
  }
  return {start: r2(start), end: r2(end)};
}

/** 2 cho doi goc may gan 1/3 va 2/3 doan, o giua khoang nghi giua hai cau; moi doan khong qua SING_SEG_MAX. */
export function planCuts(lines: Line[], start: number, end: number): [number, number] {
  const len = end - start;
  const gaps = lines.slice(1).flatMap((l, i) => {
    const g = l.start - lines[i].end;
    return g >= 0.12 ? [{t: lines[i].end + g / 2, g}] : [];
  });
  const pick = (target: number, lo: number, hi: number) => {
    let best = Math.min(hi, Math.max(lo, target));
    let cost = Infinity;
    for (const {t, g} of gaps) {
      if (t < lo || t > hi) continue;
      // Khoang nghi dai dang gia hon mot chut so voi dung 1/3
      const c = Math.abs(t - target) - Math.min(g, 2) * 1.5;
      if (c < cost) [best, cost] = [t, c];
    }
    return best;
  };
  const min = Math.min(SEG_MIN, len / 4);
  const a = pick(start + len / 3, Math.max(start + min, end - 2 * SING_SEG_MAX), Math.min(start + SING_SEG_MAX, end - 2 * min));
  const b = pick(a + (end - a) / 2, Math.max(a + min, end - SING_SEG_MAX), Math.min(a + SING_SEG_MAX, end - min));
  return [r2(a), r2(b)];
}
