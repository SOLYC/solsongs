// Hang so du lieu ca nhan dung chung web va may chu. Con so lay tu chinh sach (src/content/policies/chinh-sach-bao-mat.md).

/** Phien ban Dieu khoan + Chinh sach bao mat dang ap dung (ngay cap nhat cua bo chinh sach). Doi khi chinh sach doi: khach phai dong y lai. */
export const TERMS_VERSION = '18/12/2026';
/** Tai khoan khong hoat dong bi xoa sau 12 thang (chinh sach: "khong qua 12 thang"). */
export const INACTIVE_DAYS = 365;
/** Nhac truoc khi tu xoa. */
export const INACTIVE_WARN_DAYS = [30, 7] as const;
/** Khach tu xoa: an han truoc khi xoa han. */
export const DELETE_GRACE_DAYS = 30;
/** Link tai ban sao du lieu. */
export const EXPORT_TTL_HOURS = 72;
export const DAY_MS = 86_400_000;

/** Ben duoc nhan du lieu de cung cap dich vu (chinh sach bao mat muc 3, 6). */
export const PROCESSORS = [
  {name: 'Suno, Higgsfield, ChatGPT', role: 'tạo lời, nhạc và hình từ nội dung bạn nhập (không gồm email, số Zalo, ảnh)'},
  {name: 'OpenAI', role: 'trả lời và gợi ý trong khung chat; chuyển giọng nói thành chữ khi bạn bấm micro (Solsong không lưu bản thu)'},
  {name: 'VNPAY', role: 'xử lý thanh toán'},
  {name: 'Cloudflare', role: 'lưu trữ và vận hành website'},
  {name: 'Google (Gmail)', role: 'gửi email'},
] as const;

export type ConsentRow = {item: string; granted: boolean; version: string; at: number; device: string};
export type ProfileLogRow = {action: string; oldValue: string | null; newValue: string | null; at: number};
export type PrivacyView = {
  email: string;
  name: string;
  phone: string | null;
  createdAt: number;
  lastLoginAt: number | null;
  termsVersion: string | null;
  termsAt: number | null;
  deleteAt: number | null;
  consents: ConsentRow[];
  log: ProfileLogRow[];
  lastExport: {id: string; createdAt: number; expiresAt: number; url: string | null} | null;
  counts: {songs: number; drafts: number};
};

export const cleanPhone = (s: unknown) => String(s ?? '').replace(/[^\d+]/g, '').slice(0, 15);
export const isPhone = (s: string) => /^(\+?84|0)\d{8,10}$/.test(s);
