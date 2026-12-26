// "Video ban hat": khach tai 1 anh chan dung, AI quay nguoi trong anh hat bai nay trong phong thu (3 goc may).
// Kieu du lieu va cach chon doan hat, cho doi goc may. Dung chung cho trinh duyet va may chu.
import {OCCASIONS} from './catalog';

export const SING_MAX_SEC = 120;
export const SING_MIN_SEC = 20;
/** Moi doan gui di quay dai SEG_MIN..SING_SEG_MAX giay (MiniMax H3 chi nhan 5-15 giay). */
export const SING_SEG_MAX = 15;
const SEG_MIN = 5;
/** Diem phat khi chon cho cat: cat ngang cau hat, va moi clip them. */
const CUT_IN_LINE = 8;
const PER_CLIP = 3;
/** So lan quay lai mot goc. */
export const SING_RESHOOTS = 1;
export const SING_PHOTOS_MAX = 12;
export const SING_PHOTO_BYTES = 4 * 1024 * 1024;

export const STUDIOS = Object.keys(OCCASIONS);
const SHORT: Record<string, string> = {ky_niem: 'Kỷ niệm', ngay_cua_me: 'Ngày của Mẹ', khong_ly_do: 'Mọi dịp'};
export const studioLabel = (k: string) => SHORT[k] ?? OCCASIONS[k] ?? k;
export const CAMERAS = ['Chính diện', 'Nghiêng trái', 'Cận mặt'] as const;
/** Goc may cua doan thu i: ba goc luan phien. */
export const angleOf = (i: number) => i % CAMERAS.length;

/** review: may nghi lech mieng, cho nhan vien xem truoc khi giao (khach thay la 'save' kem checking). */
export type SingStage = 'timing' | 'prep' | 'shoot' | 'join' | 'save' | 'review' | 'ready' | 'failed';
export type Sex = 'male' | 'female';
export type SingView = {
  photoUrl: string | null;
  /** Da xac nhan 2 o ve nguoi trong anh dang dung. */
  confirmed: boolean;
  /** Giong hat cua bai khac voi nguoi trong anh: khach phai chon van dung anh nay thi moi xac nhan duoc. */
  clash: {song: Sex; photo: Sex} | null;
  studio: string;
  range: {start: number; end: number} | null;
  /** cams: trang thai 3 goc may (moi goc gom nhieu doan); shot: phan da quay xong, 0-1. */
  shoot: {stage: SingStage; cams: ('wait' | 'run' | 'done')[]; shot: number; retrying: boolean; /** Dang duoc nhan vien xem lai truoc khi giao. */ checking?: boolean; startedAt: number; error: string | null} | null;
  video: {url: string; downloadUrl: string; dur: number; size: number; height: number} | null;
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

/**
 * Cac cho doi goc may: moi doan SEG_MIN..SING_SEG_MAX giay, cat o giua khoang nghi giua hai cau, cang it doan cang tot.
 * Quy hoach dong tren cac moc co the cat; khong co khoang nghi nao vua thi moi cat ngang cau.
 */
export function planCuts(lines: Line[], start: number, end: number): number[] {
  const at = new Map<number, number>();
  for (let t = Math.ceil(start * 2) / 2; t < end; t += 0.5) at.set(r2(t), CUT_IN_LINE);
  lines.slice(1).forEach((l, i) => {
    const g = l.start - lines[i].end;
    if (g >= 0.12) at.set(r2(lines[i].end + g / 2), -Math.min(g, 2) * 1.5);
  });
  const pts = [...[...at].filter(([t]) => t > start && t < end).sort((a, b) => a[0] - b[0]), [end, 0] as [number, number]];
  const best: {cost: number; from: number}[] = [];
  pts.forEach(([t, own], i) => {
    best[i] = {cost: Infinity, from: -1};
    for (let k = i - 1; k >= -1; k--) {
      const len = r2(t - (k < 0 ? start : pts[k][0]));
      if (len > SING_SEG_MAX) break;
      if (len < SEG_MIN) continue;
      // Model tinh tien theo giay tron: phan lam tron len cung la chi phi
      const cost = (k < 0 ? 0 : best[k].cost) + own + PER_CLIP + Math.ceil(len) - len;
      if (cost < best[i].cost) best[i] = {cost, from: k};
    }
  });
  const cuts: number[] = [];
  for (let k = best[pts.length - 1].from; k >= 0; k = best[k].from) cuts.unshift(pts[k][0]);
  return cuts;
}
