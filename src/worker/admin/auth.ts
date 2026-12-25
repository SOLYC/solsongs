// Dang nhap nhan vien: Cloudflare Access xac minh email, roi ma TOTP bat buoc (may dev khong co Access thi dung ma 6 so qua email). Tach han tai khoan khach (bang users, cookie ss_sid).
import {countryOf, watchCodes, watchCountry} from './alerts';
import {deleteCookie, getCookie, setCookie} from 'hono/cookie';
import {isEmail, normEmail, randomCode, randomToken, sha256} from '../auth';
import {sendGmailSmtp} from '../gmailSmtp';
import type {Env} from '../pipeline';
import {isRole, type Role, ROLES} from '../../shared/admin';
import {accessRequired, mockLogin} from './access';
import {AdminError, auditStmt, body, type Ctx, loadStaff, sameIdentity, type Staff, staffSmtp} from './guard';
import {checkTotp, newSecret, open, seal} from './totp';

const COOKIE = '__Host-ss_admin';
const SESSION_MS = 8 * 3600_000;
const CODE_MS = 10 * 60_000;
const RESEND_MS = 30_000;
const MAX_TRIES = 5;
/** Qua Access thi TOTP la lop duy nhat cua app: dem sai theo ngay, mo ve moi khong tinh lai tu dau. */
const MAX_TOTP_DAY = 10;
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

const enrollOf = (email: string, secret: string | null) =>
  secret ? {secret, uri: `otpauth://totp/${encodeURIComponent(`Solsong Admin:${email}`)}?secret=${secret}&issuer=${encodeURIComponent('Solsong Admin')}`} : null;

/** Da qua Access: email lay tu JWT, cap ve cho buoc TOTP luon. May dev khong co Access: email = null, web hien buoc ma email. */
export async function startStaffLogin(c: Ctx) {
  if (mockLogin(c.env)) return c.json({email: null, mock: true});
  const key = adminKey(c.env);
  const email = c.get('accessEmail');
  if (email === null) return c.json({email: null});
  const s = await staffByEmail(c.env, email);
  if (!s) {
    await auditStmt(c.env, null, {perm: 'LOGIN', action: 'Mở đăng nhập', ok: false, reason: 'Email chưa được cấp tài khoản hoặc đã bị khoá'}).run();
    throw new AdminError(`${email} chưa được cấp tài khoản nhân viên, hoặc đã bị khoá. Hãy hỏi quản trị truy cập.`, 403);
  }
  const now = Date.now();
  const ticket = randomToken();
  const secret = s.totp_secret ? null : newSecret();
  await c.env.DB.prepare(
    `INSERT INTO staff_login (email, code_hash, sent_at, expires_at, day, ticket_hash, ticket_expires_at, pending_secret) VALUES (?, '', ?, 0, ?, ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET code_hash = '', expires_at = 0, totp_tries = CASE WHEN day = excluded.day THEN totp_tries ELSE 0 END, day = excluded.day,
       ticket_hash = excluded.ticket_hash, ticket_expires_at = excluded.ticket_expires_at, pending_secret = excluded.pending_secret`,
  ).bind(email, now, new Date(now).toISOString().slice(0, 10), await sha256(ticket), now + CODE_MS, secret ? await seal(key, secret) : null).run();
  return c.json({email, ticket, enroll: enrollOf(email, secret)});
}

const MOCK_ID = /^st_thu_([a-z]{2})([12])$/;
/** Ban thu: vao bang tai khoan thu theo vai tro, khong hoi ma. Moi vai tro co 2 nguoi de thu luat hai nguoi.
 *  Moi lan vao dat lai tai khoan ve dung vai tro va mo khoa, nen nguoi thu khong lam ket nhau. */
export async function mockStaffLogin(c: Ctx, role: unknown, person: unknown) {
  if (!mockLogin(c.env)) throw new AdminError('Không tìm thấy.', 404);
  if (!isRole(role)) throw new AdminError('Vai trò không hợp lệ.');
  const n = person === 2 ? 2 : 1;
  const id = `st_thu_${role.toLowerCase()}${n}`;
  const s = {id, email: `${role.toLowerCase()}${n}@thu.invalid`, name: `Người thử ${n} · ${ROLES[role as Role].label}`, role};
  await c.env.DB.prepare(
    `INSERT INTO staff (id, email, name, role, status, created_at, last_login_at, tester) VALUES (?, ?, ?, ?, 'active', ?, ?, 1)
     ON CONFLICT(id) DO UPDATE SET role = excluded.role, status = 'active', lock_reason = NULL, last_login_at = excluded.last_login_at, tester = 1`,
  ).bind(id, s.email, s.name, role, Date.now(), Date.now()).run();
  return openSession(c, s, 'Đăng nhập giả lập', false);
}
/** Doi vai tro trong ban gia lap = vao tai khoan thu cua vai tro do, giu nguyen nguoi 1 hay 2. */
export const mockPerson = (staffId: string) => (MOCK_ID.exec(staffId)?.[2] === '2' ? 2 : 1);

/** Ma email chi con cho may dev: noi co Access thi email da duoc xac minh o cong. */
function devOnly(c: Ctx) {
  if (c.env.APP_ENV !== 'local') throw new AdminError('Không còn dùng mã email. Hãy tải lại trang.', 404);
}

/** Email la nhan vien hay khong deu tra loi nhu nhau. */
export async function requestStaffCode(c: Ctx) {
  devOnly(c);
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
  devOnly(c);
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
    if (s) await watchCodes(c.env, s.id);
    throw new AdminError(BAD_CODE);
  }
  const ticket = randomToken();
  const secret = s.totp_secret ? null : newSecret();
  await c.env.DB.prepare("UPDATE staff_login SET code_hash = '', ticket_hash = ?, ticket_expires_at = ?, totp_tries = 0, pending_secret = ? WHERE email = ?")
    .bind(await sha256(ticket), Date.now() + CODE_MS, secret ? await seal(key, secret) : null, email)
    .run();
  return c.json({ticket, enroll: enrollOf(email, secret)});
}

export async function verifyStaffTotp(c: Ctx) {
  if (mockLogin(c.env)) throw new AdminError('Bản thử không dùng mã ứng dụng. Hãy tải lại trang.', 404);
  const key = adminKey(c.env);
  const b = await body(c);
  const email = normEmail(b.email);
  sameIdentity(c, email);
  const code = String(b.code ?? '').replace(/\D/g, '');
  const hash = await sha256(String(b.ticket ?? ''));
  const [s, row] = await Promise.all([staffByEmail(c.env, email), loginRow(c.env, email)]);
  if (!s || !row?.ticket_hash || row.ticket_hash !== hash || Date.now() > (row.ticket_expires_at ?? 0)) throw new AdminError('Bước đăng nhập đã hết hạn, hãy tải lại trang.');
  const slot = await c.env.DB.prepare('UPDATE staff_login SET totp_tries = totp_tries + 1 WHERE email = ? AND ticket_hash = ? AND totp_tries < ?').bind(email, hash, accessRequired(c.env) ? MAX_TOTP_DAY : MAX_TRIES).run();
  if (slot.meta.changes !== 1) throw new AdminError(accessRequired(c.env) ? `Nhập sai quá ${MAX_TOTP_DAY} lần hôm nay. Thử lại ngày mai, hoặc nhờ quản trị truy cập đặt lại mã ứng dụng.` : 'Nhập sai quá 5 lần, hãy lấy mã email mới.', 429);
  const sealed = s.totp_secret ?? row.pending_secret;
  const step = sealed ? await checkTotp(await open(key, sealed), code, s.totp_step) : null;
  if (!step) {
    await auditStmt(c.env, s, {perm: 'LOGIN', action: 'Nhập mã ứng dụng', ok: false, reason: 'Sai mã'}).run();
    await watchCodes(c.env, s.id);
    throw new AdminError('Mã ứng dụng chưa đúng. Mỗi mã chỉ dùng một lần, chờ mã mới nếu vừa dùng.');
  }
  const now = Date.now();
  // Ghi co dieu kien: cung mot ma gui hai lan chi mo duoc mot phien
  const used = await c.env.DB.prepare("UPDATE staff SET totp_secret = ?, totp_step = ?, status = 'active', last_login_at = ? WHERE id = ? AND totp_step < ? AND status != 'locked'").bind(sealed, step, now, s.id, step).run();
  if (used.meta.changes !== 1) throw new AdminError('Mã ứng dụng vừa được dùng, chờ mã mới.');
  return openSession(c, s, s.totp_secret ? 'Đăng nhập' : 'Kích hoạt mã ứng dụng và đăng nhập');
}

async function openSession(c: Ctx, s: {id: string; email: string; name: string; role: string}, action: string, capped = true) {
  const now = Date.now();
  const token = randomToken();
  const country = countryOf(c.env, c.req.raw);
  await watchCountry(c.env, s.id, country);
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO staff_sessions (token_hash, staff_id, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(await sha256(token), s.id, now, now + SESSION_MS),
    c.env.DB.prepare('DELETE FROM staff_sessions WHERE expires_at < ?').bind(now),
    // Moi nguoi toi da MAX_SESSIONS phien: dang nhap moi day phien cu nhat ra (tai khoan thu dung chung nen khong gioi han)
    ...(!capped ? [] : [c.env.DB.prepare('DELETE FROM staff_sessions WHERE staff_id = ? AND token_hash NOT IN (SELECT token_hash FROM staff_sessions WHERE staff_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)').bind(s.id, s.id, MAX_SESSIONS)]),
    c.env.DB.prepare('UPDATE staff_login SET ticket_hash = NULL, pending_secret = NULL, totp_tries = 0 WHERE email = ?').bind(s.email),
    auditStmt(c.env, s, {perm: 'LOGIN', action, to: country}),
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
