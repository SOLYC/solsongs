/** IP VNPAY goi IPN (VNPAY cung cap 2026-12-14). Sandbox cho VNPAY_ENV=test, production cho live. */
export const VNPAY_IPN_IPS = {
  test: ['113.160.92.202', '203.205.17.226', '103.220.84.4', '113.20.124.24/29', '58.187.148.88/29', '113.20.124.26/32', '58.187.148.92/32'],
  production: ['113.52.45.78', '116.97.245.130', '42.118.107.252', '113.20.97.250', '203.171.19.146', '103.220.87.4', '103.220.86.4', '103.220.86.10', '103.220.87.10', '103.220.86.139', '103.220.87.139'],
} as const;

const ipv4 = (ip: string): number | null => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip.trim());
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some(p => p > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
};

export function ipInList(ip: string | null | undefined, list: readonly string[]): boolean {
  const n = ip ? ipv4(ip.replace(/^::ffff:/, '')) : null;
  if (n === null) return false;
  return list.some(entry => {
    const [base, bitsRaw] = entry.split('/');
    const b = ipv4(base);
    const bits = bitsRaw === undefined ? 32 : Number(bitsRaw);
    if (b === null || !(bits >= 0 && bits <= 32)) return false;
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return ((n & mask) >>> 0) === ((b & mask) >>> 0);
  });
}

/** IP duoc phep goi IPN. APP_ENV=local (may dev) bo qua de test bang IPN gia lap. */
export function ipnIpAllowed(env: {APP_ENV?: string; VNPAY_ENV?: string}, ip: string | null | undefined): boolean {
  if ((env.APP_ENV ?? 'local') === 'local') return true;
  return ipInList(ip, env.VNPAY_ENV === 'production' ? VNPAY_IPN_IPS.production : VNPAY_IPN_IPS.test);
}

type D1 = {prepare(q: string): {bind(...v: unknown[]): {run(): Promise<unknown>}}};
export type VnpayLog = {
  direction: 'in' | 'out'; endpoint: string; ip?: string | null; ipAllowed?: boolean | null; txnRef?: string | null;
  request: string; httpStatus?: number | null; response?: string | null; error?: string | null;
};

/** Ghi 1 dong nhat ky VNPAY; loi ghi log khong duoc lam hong giao dich. */
export async function logVnpay(db: D1, e: VnpayLog): Promise<void> {
  try {
    await db.prepare(`INSERT INTO vnpay_logs(log_id, created_at, direction, endpoint, ip, ip_allowed, txn_ref, request, http_status, response, error)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(crypto.randomUUID(), Date.now(), e.direction, e.endpoint, e.ip ?? null, e.ipAllowed == null ? null : e.ipAllowed ? 1 : 0,
        e.txnRef ?? null, e.request.slice(0, 8000), e.httpStatus ?? null, e.response?.slice(0, 8000) ?? null, e.error?.slice(0, 2000) ?? null)
      .run();
  } catch (err) {
    console.error('vnpay_log_failed', err instanceof Error ? err.message : String(err));
  }
}
