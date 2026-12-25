// Vi RunningHub truoc cac viec ton nhieu tien (video ban hat ~$15): khong du thi khong bat dau, va goi watchdog xem vi ngay.
import type {Env} from './pipeline';
import {walletUsd} from './runninghub';

const SHORT = 'health/wallet-short';
const SHORT_MS = 2 * 3600_000;
/** Chua lai chut tien cho viec khac (tao bai, tach giong) dang chay cung luc. */
const SPARE_USD = 1;

type Short = {at: number; need: number};

/** Ghi lai la vua thieu tien cho mot viec can `need` do la. Watchdog doc moi phut (Health.plan). */
export async function markShort(env: Env, need: number) {
  await env.BLOBS.put(SHORT, JSON.stringify({at: Date.now(), need} satisfies Short), {expirationTtl: SHORT_MS / 1000});
}
export async function lastShort(env: Env): Promise<Short | null> {
  const s = await env.BLOBS.get<Short>(SHORT, 'json');
  return s && Date.now() - s.at < SHORT_MS ? s : null;
}

/** Vi co du cho viec sap lam khong. Khong hoi duoc so du thi cu cho lam: con buoc xu ly het tien giua chung. */
export async function canAfford(env: Env, need: number): Promise<boolean> {
  const left = await walletUsd(env.RUNNINGHUB_API_KEY).catch(() => null);
  if (left === null || left >= need + SPARE_USD) return true;
  await markShort(env, need + SPARE_USD).catch(() => {});
  return false;
}
