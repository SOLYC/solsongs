// Kiem quyen phia may chu va nhat ky cho moi API /api/admin/*. Khong xac dinh duoc quyen thi tu choi.
import type {Context} from 'hono';
import {type Delegation, delegable, isRole, type Perm, type Role, type Scope, scopeOf} from '../../shared/admin';
import type {Env} from '../pipeline';
import {watchViews} from './alerts';

export type Staff = {id: string; email: string; name: string; role: Role; delegations: Delegation[]; tester?: boolean};
export type Ctx = Context<{Bindings: Env; Variables: {staff: Staff; accessEmail: string | null; mailSet: boolean}}>;
/** Email dang nhap phai la email Cloudflare Access da xac thuc (accessEmail = null chi o may dev). */
export function sameIdentity(c: Ctx, email: string): void {
  const a = c.get('accessEmail');
  if (a !== null && a !== email) throw new AdminError('Email này khác email bạn đã xác minh ở cổng vào. Hãy dùng đúng email công việc.', 403);
}

export class AdminError extends Error {
  constructor(message: string, readonly status: 400 | 401 | 403 | 404 | 409 | 429 | 502 | 503 = 400) {
    super(message);
  }
}
/** Mot cau cho ca "khong co" va "khong duoc xem": khong lo ban ghi co ton tai hay khong. */
export const HIDDEN = 'Không tìm thấy, hoặc bạn không có quyền xem.';

export const uid = (p: string) => `${p}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
export const oneLine = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const multiLine = (v: unknown, max: number) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
/** ma•••@gm•••.com */
export const maskEmail = (e: string | null | undefined) => {
  const m = /^([^@]+)@([^@]+)(\.[^.@]+)$/.exec(e ?? '');
  return m ? `${m[1].slice(0, m[1].length > 3 ? 2 : 1)}•••@${m[2].slice(0, m[2].length > 3 ? 2 : 1)}•••${m[3]}` : '(không có)';
};
/** Ma theo ngay gio Viet Nam, bo ky tu de nham: HT-261221-8QXT */
export function dayId(prefix: string, now = Date.now()) {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const d = new Date(now + 7 * 3600_000).toISOString();
  return `${prefix}-${d.slice(2, 4)}${d.slice(5, 7)}${d.slice(8, 10)}-${[...crypto.getRandomValues(new Uint8Array(4))].map(x => abc[x % abc.length]).join('')}`;
}

/** Chi ban thu v1 (APP_ENV dung bang 'staging') moi cho tester doi vai tro. Ban chinh va may dev: khong. */
export const testRolesOn = (env: Env) => env.APP_ENV === 'staging';

export async function loadStaff(env: Env, id: string): Promise<Staff | null> {
  const r = await env.DB.prepare("SELECT id, email, name, role, tester FROM staff WHERE id = ? AND status = 'active'").bind(id).first<{id: string; email: string; name: string; role: string; tester: number}>();
  if (!r || !isRole(r.role)) return null;
  const tester = testRolesOn(env) && r.tester === 1;
  let delegations = await activeDelegations(env, id);
  // Tester tren v1: co san uy quyen cua vai tro dang thu, de thu duoc luong duyet. Luat hai nguoi van so theo staff id.
  if (tester) delegations = [...delegations, ...delegable(r.role).filter(p => !delegations.some(d => d.perm === p)).map(p => ({id: `test-${p}`, perm: p, limitVnd: null, expiresAt: Date.now() + 3600_000}))];
  return {id: r.id, email: r.email, name: r.name, role: r.role, delegations, tester};
}

export async function activeDelegations(env: Env, staffId: string): Promise<Delegation[]> {
  const now = Date.now();
  const {results} = await env.DB.prepare('SELECT id, perm, limit_vnd, expires_at FROM staff_delegations WHERE staff_id = ? AND revoked_at IS NULL AND starts_at <= ? AND expires_at > ? ORDER BY expires_at')
    .bind(staffId, now, now)
    .all<{id: string; perm: Perm; limit_vnd: number | null; expires_at: number}>();
  return results.map(d => ({id: d.id, perm: d.perm, limitVnd: d.limit_vnd, expiresAt: d.expires_at}));
}

/** Co quyen khong (khong ghi nhat ky): dung de an/hien nut. */
export function has(s: Staff, perm: Perm, amount = 0): boolean {
  const scope = scopeOf(s.role, perm);
  if (!scope) return false;
  return scope !== 'U' || s.delegations.some(d => d.perm === perm && (d.limitVnd === null || amount <= d.limitVnd));
}

/** from, to: gia tri truoc va sau khi doi. Khong bao gio la noi dung hay lien he cua khach. */
type Entry = {perm: string; action: string; target?: string | null; ok?: boolean; reason?: string | null; from?: string | null; to?: string | null};
export const auditStmt = (env: Env, s: {id: string; name: string; role: string} | null, e: Entry) =>
  env.DB.prepare('INSERT INTO staff_audit (id, at, staff_id, staff_name, role, perm, action, target, result, reason, old_value, new_value) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), Date.now(), s?.id ?? null, s?.name ?? null, s?.role ?? null, e.perm, e.action, e.target ?? null, e.ok === false ? 'deny' : 'allow', e.reason?.slice(0, 300) ?? null, e.from?.slice(0, 300) ?? null, e.to?.slice(0, 300) ?? null);
/** Ghi nhat ky; ghi hong thi API hong theo (khong tra du lieu ma khong co vet). */
export async function audit(c: Ctx, e: Entry) {
  await auditStmt(c.env, c.get('staff'), e).run();
  if (e.perm === 'U02' && e.ok !== false) c.executionCtx.waitUntil(watchViews(c.env, c.get('staff').id).catch(x => console.error('staff_alert_failed', String(x))));
}

/** Bat buoc co quyen; thieu thi ghi luot bi tu choi roi tra 403. */
export async function need(c: Ctx, perm: Perm, action: string, target?: string | null, amount = 0): Promise<Scope> {
  const s = c.get('staff');
  if (!has(s, perm, amount)) return refuse(c, perm, action, target, scopeOf(s.role, perm) === 'U' ? 'Không có ủy quyền còn hạn hoặc vượt trần' : 'Vai trò không có quyền');
  return scopeOf(s.role, perm)!;
}
export async function refuse(c: Ctx, perm: Perm, action: string, target: string | null | undefined, reason: string, message = 'Bạn không có quyền làm việc này.', status: 403 | 404 = 403): Promise<never> {
  await audit(c, {perm, action, target, ok: false, reason});
  throw new AdminError(message, status);
}

export async function body(c: Ctx): Promise<Record<string, unknown>> {
  const b = await c.req.json().catch(() => null);
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new AdminError('Dữ liệu gửi lên chưa đúng.');
  return b as Record<string, unknown>;
}
/** Ten nhan vien theo id, de hien nguoi lap, nguoi duyet. */
export async function staffNames(env: Env): Promise<Map<string, string>> {
  const {results} = await env.DB.prepare('SELECT id, name, role FROM staff').all<{id: string; name: string; role: string}>();
  return new Map(results.map(r => [r.id, `${r.name} (${r.role})`]));
}
export async function staffOf(env: Env, roles: Role[]): Promise<{id: string; name: string}[]> {
  return (await env.DB.prepare(`SELECT id, name FROM staff WHERE status = 'active' AND role IN (${roles.map(() => '?').join(',')}) ORDER BY name`).bind(...roles).all<{id: string; name: string}>()).results;
}

/** 25/12/2026 11:20, gio Viet Nam. */
export const vnTime = (t: number) => {
  const d = new Date(t + 7 * 3600_000).toISOString();
  return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)} ${d.slice(11, 16)}`;
};
/** Tep CSV mo duoc bang Excel (UTF-8 co BOM). O bat dau bang = + - @ them dau nhay de Excel khong chay cong thuc. */
export function csv(c: Ctx, name: string, head: string[], rows: (string | number)[][]) {
  const cell = (v: string | number) => {
    const s = typeof v === 'number' ? String(v) : /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = '\ufeff' + [head, ...rows].map(r => r.map(cell).join(',')).join('\r\n');
  const day = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  return new Response(text, {headers: {'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="solsong-${name}-${day}.csv"`, 'X-Content-Type-Options': 'nosniff'}});
}

export const smtp = (env: Env) => {
  const user = env.SMTP_GMAIL_USER?.trim();
  const password = env.SMTP_GMAIL_APP_PASSWORD;
  return user && password && env.DEV_LOGIN_CODES !== '1' ? {user, password} : null;
};

/** Hop thu gui ma va loi moi cho nhan vien: luon la email that, khong phu thuoc DEV_LOGIN_CODES cua khach. */
export const staffSmtp = (env: Env) => smtp({...env, DEV_LOGIN_CODES: undefined});
