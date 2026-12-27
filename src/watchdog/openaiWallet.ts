// So du OpenAI uoc tinh. OpenAI khong co API tra so du, nen lay so nguoi trong nhom nhap tru dan so chi tieu app tu ghi (api_spend).
// Vi dung chung cho moi ban nen chi mot Watch giu (WALLET_SITE), cong so cua tat ca cac ban.
import type {HealthCheck, OpenAiSpend} from '../shared/health';

export const WALLET_SITE = 'live';
/** Bao khi con it hon muc nay, hoac khong du dung tung nay ngay. Dat hoi som vi so uoc tinh thieu cac luot hong giua chung. */
export const LOW_USD = 5;
export const LOW_DAYS = 5;
const MAX_USD = 10_000;

export type Wallet = {
  /** So du luc nhap, cong cac lan nap sau do. */
  usd: number;
  /** Tong chi tieu cua tung key luc nhap. */
  base: Record<string, number>;
  at: number;
  by: string;
};
/** So doc duoc gan nhat cua tung ban: mot ban khong tra loi thi dung tam so cu. */
export type Seen = Record<string, OpenAiSpend>;

/** Gop theo key, khong cong theo ban: hai ban dung chung database thi cung thay mot so, cong lai la tinh hai lan. */
function merge(seen: Seen): OpenAiSpend {
  const all: OpenAiSpend = {};
  for (const site of Object.values(seen)) for (const [key, x] of Object.entries(site)) {
    const old = all[key] ?? {total: 0, week: 0};
    all[key] = {total: Math.max(old.total, x.total), week: Math.max(old.week, x.week)};
  }
  return all;
}

export const totals = (seen: Seen) => Object.fromEntries(Object.entries(merge(seen)).map(([k, x]) => [k, x.total]));

export function estimate(w: Wallet, seen: Seen) {
  const all = Object.entries(merge(seen));
  const left = w.usd - all.reduce((n, [k, x]) => n + Math.max(0, x.total - (w.base[k] ?? 0)), 0);
  const perDay = all.reduce((n, [, x]) => n + x.week, 0) / 7;
  return {left, days: perDay > 0.01 && left > 0 ? Math.floor(left / perDay) : null};
}

export function walletNote(w: Wallet, seen: Seen): string {
  const {left, days} = estimate(w, seen);
  if (left <= 0) return 'ước tính đã hết, xem số dư thật rồi gõ /openai kèm số đó';
  return `còn khoảng $${left.toFixed(2)}${days === null ? '' : days > 60 ? ', đủ hơn 2 tháng' : `, đủ khoảng ${days} ngày`}`;
}

export function walletCheck(w: Wallet | undefined, seen: Seen): HealthCheck {
  const c = {key: 'openai-wallet', label: 'Ví OpenAI (ước tính)'};
  if (!w) return {...c, ok: true, note: 'chưa nhập số dư'};
  const {left, days} = estimate(w, seen);
  const low = left < LOW_USD || (days !== null && days < LOW_DAYS);
  // Het tien that thi muc "AI viet loi (OpenAI)" bao; day chi la nhac truoc
  return {...c, ok: !low, ...(low ? {soft: true, now: true} : {}), note: walletNote(w, seen)};
}

/** "12,5", "$12.50", "50 USD" -> so tien; null: khong doc duoc. */
export function readUsd(s: string): number | null {
  const m = /^\$?\s*(\d{1,5}(?:[.,]\d{1,2})?)\s*(?:\$|usd)?$/i.exec(s.trim());
  const n = m ? Number(m[1].replace(',', '.')) : NaN;
  return n >= 0 && n <= MAX_USD ? n : null;
}
