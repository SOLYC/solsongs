// Cloudflare Turnstile: chong bot spam gui ma dang nhap va tao bai (widget "solsong" tren account SOLYC).
// Chua dat TURNSTILE_SECRET thi bo qua (vd chay local khong co khoa).
import type {Env} from './pipeline';

export const TURNSTILE_HEADER = 'X-Turnstile';

export async function turnstileOk(env: Env, token: string | undefined, ip: string | undefined): Promise<boolean> {
  const secret = env.TURNSTILE_SECRET;
  if (!secret) return true;
  if (!token || token.length > 2048) return false;
  const body = new FormData();
  body.append('secret', secret);
  body.append('response', token);
  if (ip) body.append('remoteip', ip);
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {method: 'POST', body});
    const j = (await r.json()) as {success?: boolean};
    return j.success === true;
  } catch {
    return false;
  }
}

export const TURNSTILE_FAIL = 'Chưa xác nhận được bạn không phải máy. Đợi ô kiểm tra hiện dấu ✓ rồi thử lại.';
