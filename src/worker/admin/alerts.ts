// Canh bao bat thuong ve nhan vien: dang nhap tu nuoc la, mo thong tin nhieu khach lien tuc, nhap sai ma nhieu lan.
// Moi nguoi moi loai chi mot canh bao trong 1 gio. Watchdog doc so canh bao chua xem de bao vao nhom Telegram (health.ts).
import type {AlertKind} from '../../shared/admin';
import type {Env} from '../pipeline';

const MIN = 60_000;
const VIEWS = 10;
const CODES = 5;

async function raise(env: Env, staffId: string, kind: AlertKind, detail: string) {
  const now = Date.now();
  const up = await env.DB.prepare('UPDATE staff_alerts SET detail = ? WHERE staff_id = ? AND kind = ? AND at > ? AND seen_at IS NULL').bind(detail, staffId, kind, now - 60 * MIN).run();
  if (up.meta.changes) return;
  await env.DB.prepare('INSERT INTO staff_alerts (id, at, kind, staff_id, detail) SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM staff_alerts WHERE staff_id = ? AND kind = ? AND at > ?)')
    .bind(crypto.randomUUID(), now, kind, staffId, detail, staffId, kind, now - 60 * MIN).run();
}

/** Goi sau moi lan mo lien he hoac noi dung cua khach. */
export async function watchViews(env: Env, staffId: string) {
  const r = await env.DB.prepare("SELECT COUNT(DISTINCT target) AS n FROM staff_audit WHERE staff_id = ? AND perm = 'U02' AND result = 'allow' AND at > ?").bind(staffId, Date.now() - 10 * MIN).first<{n: number}>();
  if (r!.n >= VIEWS) await raise(env, staffId, 'views', `Mở thông tin của ${r!.n} khách trong 10 phút`);
}

/** Goi sau moi lan nhap sai ma. */
export async function watchCodes(env: Env, staffId: string) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM staff_audit WHERE staff_id = ? AND perm = 'LOGIN' AND result = 'deny' AND at > ?").bind(staffId, Date.now() - 10 * MIN).first<{n: number}>();
  if (r!.n >= CODES) await raise(env, staffId, 'codes', `Nhập sai mã đăng nhập ${r!.n} lần trong 10 phút`);
}

/** Ten nuoc cua lan dang nhap, null neu khong ro. May dev chi doc header (de thu). */
export function countryOf(env: Env, req: Request): string | null {
  const code = (env.APP_ENV === 'local' ? null : (req as {cf?: {country?: string}}).cf?.country) ?? req.headers.get('CF-IPCountry');
  if (!code || !/^[A-Z][A-Z0-9]$/.test(code) || code === 'XX') return null;
  if (code === 'T1') return 'mạng Tor';
  return new Intl.DisplayNames(['vi'], {type: 'region'}).of(code) ?? code;
}
const HOME = new Intl.DisplayNames(['vi'], {type: 'region'}).of('VN');
/** Viet Nam va nuoc tung dang nhap trong 180 ngay qua la quen. Goi truoc khi ghi nhat ky lan dang nhap nay. */
export async function watchCountry(env: Env, staffId: string, country: string | null) {
  if (!country || country === HOME) return;
  const known = await env.DB.prepare("SELECT 1 FROM staff_audit WHERE staff_id = ? AND perm = 'LOGIN' AND result = 'allow' AND new_value = ? AND at > ? LIMIT 1").bind(staffId, country, Date.now() - 180 * 1440 * MIN).first();
  if (!known) await raise(env, staffId, 'country', `Đăng nhập từ nước lạ: ${country}`);
}
