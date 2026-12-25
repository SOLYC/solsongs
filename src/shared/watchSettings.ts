// Cai dat bot canh bao: sua trong /admin, worker web giu trong KV, watchdog doc moi phut.

export type MsgKind = 'bad' | 'warn' | 'ok' | 'version' | 'probe';
export const MSG_KINDS: {key: MsgKind; label: string; hint: string}[] = [
  {key: 'bad', label: 'Lỗi', hint: 'Khách đang bị ảnh hưởng. Luôn gửi, không tắt được.'},
  {key: 'warn', label: 'Cần để ý', hint: 'Vẫn chạy, nhưng nên xem.'},
  {key: 'ok', label: 'Đã ổn lại', hint: 'Lỗi đã hết, kèm thời gian lỗi.'},
  {key: 'version', label: 'Lên bản mới, đổi key', hint: 'Ai deploy bản nào, kiểm tra đạt mấy mục.'},
  {key: 'probe', label: 'Bài hát thử xong', hint: 'Mỗi ngày một tin.'},
];
/** So gio giua hai lan nhac; 0 = khong nhac. */
export const REMIND_BAD = [1, 3, 6, 12, 0];
export const REMIND_WARN = [12, 24, 72, 0];
/** Tin tinh trang dinh ky: so gio giua hai tin; 0 = tat. Chia het 24 de luon roi vao gio co dinh. */
export const PULSE = [1, 3, 6, 12, 0];

/** Moi gio trong ngay la gio Viet Nam, 0-23. */
export type WatchSettings = {
  send: Record<MsgKind, boolean>;
  loud: Record<MsgKind, boolean>;
  remindBad: number;
  remindWarn: number;
  pulse: number;
  daily: boolean;
  dailyAt: number;
  quiet: boolean;
  quietFrom: number;
  quietTo: number;
  walletLow: number;
  walletEmpty: number;
  /** Ngan sach AI moi thang (USD), bao khi dung toi 80% va 100%; 0 = khong dat. */
  budget: number;
  probe: boolean;
  probeAt: number;
};
export const DEFAULT_SETTINGS: WatchSettings = {
  send: {bad: true, warn: true, ok: true, version: true, probe: true},
  loud: {bad: true, warn: false, ok: false, version: false, probe: false},
  remindBad: 6, remindWarn: 24,
  pulse: 1,
  daily: true, dailyAt: 8,
  quiet: false, quietFrom: 22, quietTo: 7,
  // Mot video ban hat 2 phut ton khoang $15: do la khong du 1 video, vang la con khoang 3 video
  walletLow: 45, walletEmpty: 15,
  budget: 500,
  probe: true, probeAt: 7,
};

/** Du lieu tu ngoai -> cai dat hop le, hoac mot cau noi sai o dau. Chi giu cac truong da biet. */
export function parseSettings(raw: unknown): WatchSettings | string {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const out = structuredClone(DEFAULT_SETTINGS);
  for (const {key} of MSG_KINDS) for (const f of ['send', 'loud'] as const) {
    if (typeof r[f]?.[key] !== 'boolean') return 'Phần “Tin nào được gửi” chưa đúng.';
    out[f][key] = r[f][key];
  }
  out.send.bad = true;
  for (const f of ['daily', 'quiet', 'probe'] as const) {
    if (typeof r[f] !== 'boolean') return 'Có công tắc chưa đúng.';
    out[f] = r[f];
  }
  for (const f of ['dailyAt', 'quietFrom', 'quietTo', 'probeAt'] as const) {
    if (!Number.isInteger(r[f]) || r[f] < 0 || r[f] > 23) return 'Giờ phải từ 0 đến 23.';
    out[f] = r[f];
  }
  if (!REMIND_BAD.includes(r.remindBad) || !REMIND_WARN.includes(r.remindWarn)) return 'Thời gian nhắc lại chưa đúng.';
  if (!PULSE.includes(r.pulse)) return 'Chu kỳ tin tình trạng chưa đúng.';
  out.pulse = r.pulse;
  out.remindBad = r.remindBad;
  out.remindWarn = r.remindWarn;
  for (const f of ['walletLow', 'walletEmpty'] as const) {
    if (typeof r[f] !== 'number' || !(r[f] >= 0 && r[f] <= 10_000)) return 'Ngưỡng ví phải là số từ 0 đến 10.000.';
    out[f] = r[f];
  }
  if (r.budget !== undefined) {
    if (typeof r.budget !== 'number' || !(r.budget >= 0 && r.budget <= 100_000)) return 'Ngân sách phải là số từ 0 đến 100.000.';
    out.budget = r.budget;
  }
  if (out.walletEmpty >= out.walletLow) return 'Ngưỡng báo lỗi của ví phải thấp hơn ngưỡng cần để ý.';
  if (out.quiet && out.quietFrom === out.quietTo) return 'Giờ yên phải có giờ bắt đầu khác giờ kết thúc.';
  return out;
}

export const vnHour = (now: number) => new Date(now + 7 * 3600_000).getUTCHours();
export const inQuiet = (c: WatchSettings, now: number) => {
  const h = vnHour(now);
  return c.quiet && (c.quietFrom < c.quietTo ? h >= c.quietFrom && h < c.quietTo : h >= c.quietFrom || h < c.quietTo);
};

/** Watchdog hoi moi phut. test: lan bam "Gui tin thu" gan nhat. */
export type WatchPlan = {settings: WatchSettings; test: {at: number; by: string} | null; /** Luc gan nhat web phai dung mot viec vi vi thieu tien; 0 = khong co. */ short?: number};
export type BotView = {settings: WatchSettings; saved: {by: string; at: number} | null; /** Dang nhap gia lap (v1): luu rieng de xem thu, bot that khong doc. */ demo?: boolean};
