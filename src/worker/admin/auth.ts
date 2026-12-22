// Dang nhap nhan vien: ma 6 so qua email, roi ma TOTP bat buoc. Tach han tai khoan khach (bang users, cookie ss_sid).
import {deleteCookie, getCookie, setCookie} from 'hono/cookie';
import {isEmail, normEmail, randomCode, randomToken, sha256} from '../auth';
import {sendGmailSmtp} from '../gmailSmtp';
import type {Env} from '../pipeline';
import {AdminError, auditStmt, body, type Ctx, loadStaff, sameIdentity, type Staff, staffSmtp} from './guard';
import {checkTotp, newSecret, open, seal} from './totp';

const COOKIE = '__Host-ss_admin';
const SESSION_MS = 8 * 3600_000;
const CODE_MS = 10 * 60_000;
const RESEND_MS = 30_000;
const MAX_TRIES = 5;
const MAX_SENDS = 10;
const MAX_SESSIONS = 2;
const BAD_CODE = 'Mã chưa đúng hoặc đã hết hạn.';

type StaffRow = {id: string; email: string; name: string; role: string; status: string; totp_secret: string | null; totp_step: number};
type LoginRow = {
  email: string; code_hash: string; sent_at: number; expires_at: number; tries: number; sends_today: number; day: string;
  ticket_hash: string | null; ticket_expires_at: number | null; totp_tries: number; pending_secret: string | null;
};
const staffByEmail = (env: Env, email: string) => env.DB.prepare("SELECT * FROM staff WHERE email = ? AND status != 'locked'").bind(email).first<StaffRow>();
const loginRow = (env: Env, email: string) => env.DB.prepare('SELECT * FROM staff_login WHERE email = ?').bind(email).first<LoginRow>();

function adminKey(env: Env): string {
  if (!env.ADMIN_SECRET || env.ADMIN_SECRET.length < 32) throw new AdminError('Trang quản trị chưa được cấu hình (thiếu ADMIN_SECRET).', 503);
  return env.ADMIN_SECRET;
}
/** Hien ma email tren man hinh: CHI may dev (APP_ENV=local, localhost, DEV_LOGIN_CODES=1). v1 va ban chinh khong bao gio. TOTP luon bat buoc. */
export const showsCode = (env: Env, hostname: string) =>
  env.APP_ENV === 'local' && env.DEV_LOGIN_CODES === '1' && ['localhost', '127.0.0.1'].includes(hostname);

/** Email la nhan vien hay khong deu tra loi nhu nhau. */
export async function requestStaffCode(c: Ctx) {
  adminKey(c.env);
  const email = normEmail((await body(c)).email);
  if (!isEmail(email)) throw new AdminError('Email chưa đúng định dạng.');
  sameIdentity(c, email);
  const dev = showsCode(c.env, new URL(c.req.url).hostname);
  const cred = staffSmtp(c.env);
  if (!dev && !cred) throw new AdminError('Chưa cấu hình gửi email nên chưa đăng nhập được.', 503);
  const s = await staffByEmail(c.env, email);
  if (!s) return c.json({ok: true});
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  const prev = await loginRow(c.env, email);
  const sends = prev?.day === day ? prev.sends_today + 1 : 1;
  // Gui qua day / qua nhieu: im lang, vi bao loi rieng se lo email nay la nhan vien
  if ((prev && now - prev.sent_at < RESEND_MS) || sends > MAX_SENDS) return c.json({ok: true});
  const code = randomCode();
  await c.env.DB.prepare(
    `INSERT INTO staff_login (email, code_hash, sent_at, expires_at, sends_today, day) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, sent_at = excluded.sent_at, expires_at = excluded.expires_at, tries = 0,
       sends_today = excluded.sends_today, day = excluded.day, ticket_hash = NULL, ticket_expires_at = NULL, totp_tries = 0, pending_secret = NULL`,
  ).bind(email, await sha256(`staff:${email}:${code}`), now, now + CODE_MS, sends, day).run();
  if (dev) return c.json({ok: true, devCode: code});
  c.executionCtx.waitUntil(
    sendGmailSmtp({
      ...cred!, recipient: email, fromName: 'Solsong Admin', subject: `Mã đăng nhập Solsong Admin: ${code}`,
      text: `Mã đăng nhập Solsong Admin: ${code}\n\nMã có hiệu lực trong 10 phút. Nếu bạn không đăng nhập, hãy báo quản trị truy cập.`,
    }).catch(e => console.error('admin_login_mail_failed', e instanceof Error ? e.message : String(e))),
  );
  return c.json({ok: true});
}

export async function verifyStaffCode(c: Ctx) {
  const key = adminKey(c.env);
  const b = await body(c);
  const email = normEmail(b.email);
  sameIdentity(c, email);
  const code = String(b.code ?? '').replace(/\D/g, '');
  const [s, row] = await Promise.all([staffByEmail(c.env, email), loginRow(c.env, email)]);
  if (!s || !row || !row.code_hash || Date.now() > row.expires_at) throw new AdminError(BAD_CODE);
  // Tru luot truoc khi so ma: nhieu request cung luc khong thu qua 5 lan
  const slot = await c.env.DB.prepare('UPDATE staff_login SET tries = tries + 1 WHERE email = ? AND code_hash = ? AND tries < ?').bind(email, row.code_hash, MAX_TRIES).run();
  if (slot.meta.changes !== 1 || (await sha256(`staff:${email}:${code}`)) !== row.code_hash) {
    await auditStmt(c.env, s, {perm: 'LOGIN', action: 'Nhập mã email', ok: false, reason: 'Sai mã'}).run();
    throw new AdminError(BAD_CODE);
  }
  const ticket = randomToken();
  const secret = s.totp_secret ? null : newSecret();
  await c.env.DB.prepare("UPDATE staff_login SET code_hash = '', ticket_hash = ?, ticket_expires_at = ?, totp_tries = 0, pending_secret = ? WHERE email = ?")
    .bind(await sha256(ticket), Date.now() + CODE_MS, secret ? await seal(key, secret) : null, email)
    .run();
  return c.json({
    ticket,
    enroll: secret ? {secret, uri: `otpauth://totp/${encodeURIComponent(`Solsong Admin:${email}`)}?secret=${secret}&issuer=${encodeURIComponent('Solsong Admin')}`} : null,
  });
}

export async function verifyStaffTotp(c: Ctx) {
  const key = adminKey(c.env);
  const b = await body(c);
  const email = normEmail(b.email);
  sameIdentity(c, email);
  const code = String(b.code ?? '').replace(/\D/g, '');
  const hash = await sha256(String(b.ticket ?? ''));
  const [s, row] = await Promise.all([staffByEmail(c.env, email), loginRow(c.env, email)]);
  if (!s || !row?.ticket_hash || row.ticket_hash !== hash || Date.now() > (row.ticket_expires_at ?? 0)) throw new AdminError('Phiên đăng nhập đã hết hạn, hãy lấy mã email mới.');
  const slot = await c.env.DB.prepare('UPDATE staff_login SET totp_tries = totp_tries + 1 WHERE email = ? AND ticket_hash = ? AND totp_tries < ?').bind(email, hash, MAX_TRIES).run();
  if (slot.meta.changes !== 1) throw new AdminError('Nhập sai quá 5 lần, hãy lấy mã email mới.', 429);
  const sealed = s.totp_secret ?? row.pending_secret;
  const step = sealed ? await checkTotp(await open(key, sealed), code, s.totp_step) : null;
  if (!step) {
    await auditStmt(c.env, s, {perm: 'LOGIN', action: 'Nhập mã ứng dụng', ok: false, reason: 'Sai mã'}).run();
    throw new AdminError('Mã ứng dụng chưa đúng. Mỗi mã chỉ dùng một lần, chờ mã mới nếu vừa dùng.');
  }
  const now = Date.now();
  // Ghi co dieu kien: cung mot ma gui hai lan chi mo duoc mot phien
  const used = await c.env.DB.prepare("UPDATE staff SET totp_secret = ?, totp_step = ?, status = 'active', last_login_at = ? WHERE id = ? AND totp_step < ? AND status != 'locked'").bind(sealed, step, now, s.id, step).run();
  if (used.meta.changes !== 1) throw new AdminError('Mã ứng dụng vừa được dùng, chờ mã mới.');
  return openSession(c, s, s.totp_secret ? 'Đăng nhập' : 'Kích hoạt mã ứng dụng và đăng nhập');
}

async function openSession(c: Ctx, s: StaffRow, action: string) {
  const now = Date.now();
  const token = randomToken();
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO staff_sessions (token_hash, staff_id, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(await sha256(token), s.id, now, now + SESSION_MS),
    c.env.DB.prepare('DELETE FROM staff_sessions WHERE expires_at < ?').bind(now),
    // Moi nguoi toi da MAX_SESSIONS phien: dang nhap moi day phien cu nhat ra
    c.env.DB.prepare('DELETE FROM staff_sessions WHERE staff_id = ? AND token_hash NOT IN (SELECT token_hash FROM staff_sessions WHERE staff_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)').bind(s.id, s.id, MAX_SESSIONS),
    c.env.DB.prepare('UPDATE staff_login SET ticket_hash = NULL, pending_secret = NULL WHERE email = ?').bind(s.email),
    auditStmt(c.env, s, {perm: 'LOGIN', action}),
  ]);
  setCookie(c, COOKIE, token, {path: '/', httpOnly: true, secure: true, sameSite: 'Strict', maxAge: SESSION_MS / 1000});
  return c.json({ok: true});
}

export async function sessionStaff(c: Ctx): Promise<Staff | null> {
  const token = getCookie(c, COOKIE);
  if (!token) return null;
  const r = await c.env.DB.prepare('SELECT staff_id FROM staff_sessions WHERE token_hash = ? AND expires_at > ?').bind(await sha256(token), Date.now()).first<{staff_id: string}>();
  return r ? loadStaff(c.env, r.staff_id) : null;
}

export async function logoutStaff(c: Ctx) {
  const token = getCookie(c, COOKIE);
  if (token) await c.env.DB.prepare('DELETE FROM staff_sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  deleteCookie(c, COOKIE, {path: '/', secure: true});
  return c.json({ok: true});
}
