// Tai khoan: dang nhap bang ma 6 so gui qua email, khong mat khau (thiet ke ref/solsongs-v3.2.html).
// Ma va token phien chi luu hash trong D1. Cookie HttpOnly giu token.
import {sendGmailSmtp} from './gmailSmtp';
import type {Env} from './pipeline';
import {DAY_MS, TERMS_VERSION} from '../shared/privacy';

export const SESSION_COOKIE = 'ss_sid';
const CODE_TTL_MS = 10 * 60_000;
const RESEND_MS = 30_000;
const MAX_TRIES = 5;
const MAX_SENDS_PER_DAY = 10;
/** "Ghi nho dang nhap": 30 ngay. Khong ghi nho: cookie phien trinh duyet, server giu toi da 1 ngay. */
export const REMEMBER_SEC = 30 * 24 * 3600;
const SHORT_MS = 24 * 3600_000;
/** Max songs per account in 24 hours (anti-abuse, each song costs real money). 0 = off (turned off 2026-12-07, was 10). */
export const DAILY_ORDER_LIMIT = 0;

export type User = {email: string; name: string; createdAt: number; phone?: string | null; termsOk?: boolean; deleteAt?: number | null};
type UserRow = {email: string; name: string; created_at: number; phone?: string | null; terms_version?: string | null; delete_at?: number | null; last_seen_at?: number | null};
const USER_COLS = 'u.email, u.name, u.created_at, u.phone, u.terms_version, u.delete_at, u.last_seen_at';
/** Thong tin may khach ghi kem dong y / thay doi ho so. */
export type ReqMeta = {ip?: string | null; ua?: string | null};

export const normEmail = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/^mailto:/, '').replace(/[<>\s]/g, '');
export const isEmail = (s: string) => s.length <= 120 && /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(s);
export const cleanName = (s: unknown) => String(s ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);

const toUser = (r: UserRow): User => ({email: r.email, name: r.name, createdAt: r.created_at, phone: r.phone ?? null, termsOk: r.terms_version === TERMS_VERSION, deleteAt: r.delete_at ?? null});
const today = () => new Date().toISOString().slice(0, 10);

export async function sha256(s: string) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}

export function randomCode() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return String(a[0] % 1_000_000).padStart(6, '0');
}

export function randomToken() {
  const a = new Uint8Array(32);
  crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function getUser(env: Env, email: string): Promise<User | null> {
  const r = await env.DB.prepare(`SELECT ${USER_COLS} FROM users u WHERE u.email = ?`).bind(email).first<UserRow>();
  return r ? toUser(r) : null;
}

/** Ghi mot lan dong y (hoac rut lai) vao lich su va cap nhat phien ban dieu khoan cua tai khoan. */
export async function recordTerms(env: Env, email: string, meta: ReqMeta) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO consents (id, email, item, granted, version, at, ip, user_agent) VALUES (?, ?, ?, 1, ?, ?, ?, ?)').bind(
      crypto.randomUUID(),
      email,
      'terms',
      TERMS_VERSION,
      now,
      meta.ip ?? null,
      (meta.ua ?? '').slice(0, 300) || null,
    ),
    env.DB.prepare('UPDATE users SET terms_version = ?, terms_at = ? WHERE email = ?').bind(TERMS_VERSION, now, email),
  ]);
}

export class AuthError extends Error {
  constructor(message: string, readonly status: 400 | 429 = 400) {
    super(message);
  }
}

/** Loi gui ma: ghi loi that vao log (khong kem email khach); chi bao kiem tra dia chi khi may chu mail tu choi nguoi nhan. */
export function codeMailError(e: unknown): AuthError {
  const message = e instanceof Error ? e.message : String(e);
  console.error('login code mail failed:', message);
  return new AuthError(
    /\((501|550|553)\)/.test(message)
      ? 'Chưa gửi được mã tới email này. Kiểm tra lại địa chỉ hoặc thử lại sau.'
      : 'Hệ thống gửi email đang gặp sự cố, chưa gửi được mã. Thử lại sau ít phút nhé.',
  );
}

/** Gui ma dang nhap. Tra ve email da co tai khoan chua; `devCode` chi co khi DEV_LOGIN_CODES=1 (chay local). */
export async function requestCode(env: Env, rawEmail: unknown): Promise<{known: boolean; devCode?: string}> {
  const email = normEmail(rawEmail);
  if (!isEmail(email)) throw new AuthError('Email chưa đúng định dạng.');
  const now = Date.now();
  const prev = await env.DB.prepare('SELECT sent_at, sends_today, day FROM login_codes WHERE email = ?')
    .bind(email)
    .first<{sent_at: number; sends_today: number; day: string}>();
  if (prev && now - prev.sent_at < RESEND_MS) throw new AuthError('Vừa gửi mã xong, chờ vài giây rồi gửi lại nhé.', 429);
  const sends = prev && prev.day === today() ? prev.sends_today + 1 : 1;
  if (sends > MAX_SENDS_PER_DAY) throw new AuthError('Email này đã nhận quá nhiều mã hôm nay. Thử lại vào ngày mai.', 429);

  const code = randomCode();
  const dev = env.DEV_LOGIN_CODES === '1';
  if (!dev) {
    const user = env.SMTP_GMAIL_USER?.trim();
    const password = env.SMTP_GMAIL_APP_PASSWORD;
    if (!user || !password) throw new AuthError('Chưa gửi được mã đăng nhập. Thử lại sau ít phút.');
    const mail = loginEmail(code);
    await sendGmailSmtp({user, password, recipient: email, fromName: 'Solsong', subject: mail.subject, text: mail.text, html: mail.html}).catch(e => {
      throw codeMailError(e);
    });
  }
  await env.DB.prepare(
    `INSERT INTO login_codes (email, code_hash, sent_at, expires_at, tries, sends_today, day) VALUES (?, ?, ?, ?, 0, ?, ?)
     ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, sent_at = excluded.sent_at, expires_at = excluded.expires_at,
       tries = 0, sends_today = excluded.sends_today, day = excluded.day`,
  )
    .bind(email, await sha256(`${email}:${code}`), now, now + CODE_TTL_MS, sends, today())
    .run();
  const known = !!(await getUser(env, email));
  return dev ? {known, devCode: code} : {known};
}

/** Kiem tra ma; dung thi tao tai khoan (neu moi), mo phien va gom cac don cu co cung email. */
export async function verifyCode(env: Env, body: {email?: unknown; code?: unknown; name?: unknown; remember?: unknown; accept?: unknown}, meta: ReqMeta = {}) {
  const email = normEmail(body.email);
  const code = String(body.code ?? '').replace(/\D/g, '');
  const row = await env.DB.prepare('SELECT code_hash, expires_at, tries FROM login_codes WHERE email = ?')
    .bind(email)
    .first<{code_hash: string; expires_at: number; tries: number}>();
  if (!row) throw new AuthError('Hãy bấm "Nhận mã đăng nhập" trước.');
  if (Date.now() > row.expires_at) throw new AuthError('Mã đã hết hạn, bấm Gửi lại mã.');
  if (row.tries >= MAX_TRIES) throw new AuthError('Nhập sai quá 5 lần, hãy gửi lại mã mới.');
  if ((await sha256(`${email}:${code}`)) !== row.code_hash) {
    await env.DB.prepare('UPDATE login_codes SET tries = tries + 1 WHERE email = ?').bind(email).run();
    throw new AuthError(row.tries + 1 >= MAX_TRIES ? 'Nhập sai quá 5 lần, hãy gửi lại mã mới.' : 'Mã chưa đúng, kiểm tra lại email nhé.');
  }
  if (await env.DB.prepare('SELECT 1 FROM users WHERE email = ? AND locked_at IS NOT NULL').bind(email).first()) {
    throw new AuthError('Tài khoản này đang bị khoá. Bạn liên hệ Solsong ở trang Hỗ trợ để được mở lại nhé.');
  }
  const now = Date.now();
  let user = await getUser(env, email);
  if (!user) {
    const name = cleanName(body.name);
    if (name.length < 2) throw new AuthError('Hãy nhập tên hiển thị (ít nhất 2 ký tự).');
    if (body.accept !== true) throw new AuthError('Hãy đồng ý Điều khoản sử dụng và Chính sách bảo mật để tạo tài khoản.');
    await env.DB.prepare('INSERT INTO users (email, name, created_at, last_login_at, last_seen_at) VALUES (?, ?, ?, ?, ?)').bind(email, name, now, now, now).run();
    await recordTerms(env, email, meta);
    user = (await getUser(env, email))!;
  } else {
    await env.DB.prepare('UPDATE users SET last_login_at = ?, last_seen_at = ?, inactive_warn = 0 WHERE email = ?').bind(now, now, email).run();
    if (body.accept === true && !user.termsOk) await recordTerms(env, email, meta);
    user = (await getUser(env, email))!;
  }
  await env.DB.prepare('DELETE FROM login_codes WHERE email = ?').bind(email).run();
  const remember = body.remember !== false;
  const token = randomToken();
  await env.DB.prepare('INSERT INTO sessions (token_hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256(token), email, now, now + (remember ? REMEMBER_SEC * 1000 : SHORT_MS))
    .run();
  await claimByEmail(env, email);
  return {user, token, remember};
}

export async function sessionUser(env: Env, token: string | undefined): Promise<User | null> {
  if (!token) return null;
  const now = Date.now();
  const r = await env.DB.prepare(`SELECT ${USER_COLS} FROM sessions s JOIN users u ON u.email = s.email WHERE s.token_hash = ? AND s.expires_at > ? AND u.locked_at IS NULL`)
    .bind(await sha256(token), now)
    .first<UserRow>();
  if (!r) return null;
  // Dang dung phien = con hoat dong: tinh moc tu xoa 12 thang tu day (ghi toi da 1 lan/ngay)
  if (!r.last_seen_at || now - r.last_seen_at > DAY_MS) {
    await env.DB.prepare('UPDATE users SET last_seen_at = ?, inactive_warn = 0 WHERE email = ?').bind(now, r.email).run();
  }
  return toUser(r);
}

export async function endSession(env: Env, token: string | undefined) {
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
}

export async function renameUser(env: Env, email: string, raw: unknown, meta: ReqMeta = {}): Promise<User> {
  const name = cleanName(raw);
  if (name.length < 2) throw new AuthError('Tên hiển thị cần ít nhất 2 ký tự.');
  const old = await getUser(env, email);
  await env.DB.prepare('UPDATE users SET name = ? WHERE email = ?').bind(name, email).run();
  if (old && old.name !== name) {
    await env.DB.prepare('INSERT INTO profile_log (id, email, action, old_value, new_value, at, ip) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), email, 'name', old.name, name, Date.now(), meta.ip ?? null)
      .run();
  }
  return (await getUser(env, email))!;
}

/** Gom don chua co chu ma email trong bang hoi trung voi tai khoan. */
export async function claimByEmail(env: Env, email: string) {
  await env.DB.prepare("UPDATE orders SET owner_email = ? WHERE owner_email IS NULL AND stage != 'deleted' AND lower(trim(json_extract(answers, '$.email'))) = ?")
    .bind(email, email)
    .run();
}

/** Gom cac bai da tao tren trinh duyet nay (danh sach id trong localStorage), chi don chua co chu. */
export async function claimIds(env: Env, email: string, ids: unknown) {
  const list = (Array.isArray(ids) ? ids : []).filter((x): x is string => typeof x === 'string' && /^[a-z0-9]{6,32}$/i.test(x)).slice(0, 50);
  if (!list.length) return;
  await env.DB.batch(list.map(id => env.DB.prepare("UPDATE orders SET owner_email = ? WHERE id = ? AND owner_email IS NULL AND stage != 'deleted'").bind(email, id)));
}

export async function ordersToday(env: Env, email: string) {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM orders WHERE owner_email = ? AND created_at > ? AND replaced_by IS NULL')
    .bind(email, Date.now() - 24 * 3600_000)
    .first<{n: number}>();
  return r?.n ?? 0;
}

function loginEmail(code: string) {
  const subject = `Mã đăng nhập Solsong: ${code}`;
  const text = `Mã đăng nhập Solsong của bạn: ${code}\n\nMã có hiệu lực trong 10 phút. Nếu bạn không yêu cầu đăng nhập, hãy bỏ qua email này.\n\nSolsong`;
  const html = `<!doctype html><html lang="vi"><body style="margin:0;background:#f6efe4;font-family:Arial,sans-serif;color:#221a33">
<div style="max-width:460px;margin:0 auto;padding:32px 20px">
<div style="background:#fff;border-radius:20px;padding:28px 26px;text-align:center">
<p style="margin:0 0 6px;font-size:12px;letter-spacing:.18em;font-weight:700;color:#c95a1e">SOLSONG</p>
<h1 style="margin:0 0 14px;font-family:Georgia,serif;font-weight:500;font-size:24px">Mã đăng nhập của bạn</h1>
<p style="margin:0 0 18px;font-size:34px;font-weight:800;letter-spacing:.3em;color:#221a33">${code}</p>
<p style="margin:0;font-size:14px;color:#6b6280">Mã có hiệu lực trong 10 phút. Nếu bạn không yêu cầu đăng nhập, hãy bỏ qua email này.</p>
</div></div></body></html>`;
  return {subject, text, html};
}
