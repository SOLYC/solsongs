// Trang "Xuong video" (/xuong-video): xem lai tung goc quay cua "Video ban hat" truoc khi ghep. Kieu du lieu va cach ket luan do lech tieng.
import type {SingStage} from './singVideo';

/** Moi 4 giay cua clip: [lech bao nhieu ms so voi bai goc, do khop 0-1]; null: doan im lang, khong do duoc. */
export type SyncWindow = [number, number] | null;
export const SYNC_SEC = 4;
/** Duoi muc nay thi tieng trong clip khong phai bai goc. */
const SAME = 0.6;
/** Lech tu chung nay mat nguoi bat dau thay. */
const LATE_MS = 60;

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'none';
export const windowTone = (w: SyncWindow): Tone => (!w ? 'none' : w[1] < SAME ? 'bad' : Math.abs(w[0]) >= LATE_MS || w[1] < 0.9 ? 'warn' : 'ok');

export type Verdict = {tone: Tone; label: string; text: string};
export function verdict(sync: SyncWindow[] | undefined): Verdict {
  const w = (sync ?? []).flatMap((x, i) => (x ? [{t: i * SYNC_SEC, ms: x[0], fit: x[1]}] : []));
  if (!w.length) return {tone: 'none', label: 'Chưa đo', text: 'Chưa có số đo tiếng của clip này.'};
  const other = w.filter(x => x.fit < SAME);
  if (other.length * 2 > w.length) {
    return {tone: 'bad', label: 'Model tự hát lại', text: 'Tiếng trong clip không phải bài gốc. Miệng chạy theo tiếng model tự tạo nên lệch khi ghép với bài gốc.'};
  }
  const late = w.filter(x => x.fit >= SAME && Math.abs(x.ms) >= LATE_MS);
  if (late.length) {
    const max = Math.max(...late.map(x => Math.abs(x.ms)));
    return {tone: 'warn', label: `Lệch tới ${max} ms`, text: `${late[0].t ? `Khớp lúc đầu, từ khoảng giây ${late[0].t}` : 'Ngay từ đầu'} tiếng trong clip lệch tới ${max} ms so với bài gốc.`};
  }
  if (other.length) return {tone: 'warn', label: 'Có đoạn khác bài gốc', text: `Tiếng trong clip khác bài gốc quanh giây ${other.map(x => x.t).join(', ')}.`};
  return {tone: 'ok', label: 'Khớp tiếng gốc', text: 'Tiếng trong clip trùng bài gốc từ đầu tới cuối. Nếu miệng vẫn lệch thì do model quay miệng sai, không phải do tiếng.'};
}

/** May nghi mieng se lech thay ro: tieng clip phan lon khong phai bai goc, hoac lech tu 60 ms o it nhat hai moc do. */
export function suspect(sync: SyncWindow[] | undefined): boolean {
  if (verdict(sync).tone === 'bad') return true;
  return (sync ?? []).filter(x => x && x[1] >= SAME && Math.abs(x[0]) >= LATE_MS).length >= 2;
}

export type LabItem = {id: string; title: string; startedAt: number; stage: SingStage; dur: number; done: number; tone: Tone; badge: string};
export type LabCam = {
  name: string; state: 'wait' | 'run' | 'done'; start: number | null; end: number | null; secs: number | null; tries: number;
  runSince: number | null; tookMs: number | null; cost: number | null; task: string | null; error: string | null;
  clip: string | null; sync: SyncWindow[]; prompt: string;
  /** false: don cu khong luu prompt, dung lai tu prompt hien tai. */
  promptExact: boolean;
};
export type LabVideo = LabItem & {
  studio: string; start: number; end: number; cost: number; error: string | null; look: string | null;
  photo: string | null; studioImg: string; song: string; final: string | null; cams: LabCam[]; model: string; format: string;
};
