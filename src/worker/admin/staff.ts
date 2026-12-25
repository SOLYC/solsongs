// Nhan su, uy quyen va hop duyet hai nguoi. Nguoi lap, nguoi huong quyen khong tu duyet.
import type {ApprovalKind, AlertRow, ApprovalView, AuditView, PrivacyRow, SongReportRow, StaffRow} from '../../shared/admin';
import {APPROVAL_LABEL, delegable, isPerm, isRole, type Perm, PERMS, permsOf, type Role, ROLES} from '../../shared/admin';
import {reportLabel} from '../../shared/reports';
import {cleanName, isEmail, normEmail} from '../auth';
import {sendGmailSmtp} from '../gmailSmtp';
import {appOrigin, getRow, type Env} from '../pipeline';
import {applyAction} from '../reports';
import {AdminError, audit, body, type Ctx, has, HIDDEN, maskEmail, multiLine, need, oneLine, refuse, staffNames, type Staff, staffSmtp, uid} from './guard';

const DAY = 86400_000;
type Payload = {name?: string; role?: Role; perm?: Perm; limitVnd?: number | null; expiresAt?: number};
type Raw = {id: string; kind: ApprovalKind; target: string; payload: string; reason: string; created_by: string; created_at: number; status: string; decided_by: string | null; decided_at: number | null};
const RULE: Record<ApprovalKind, {make: Perm; decide: Perm}> = {
  invite: {make: 'A02', decide: 'A03'}, role: {make: 'A02', decide: 'A03'}, delegate: {make: 'A02', decide: 'A03'}, unlock: {make: 'A02', decide: 'A03'}, reset_mfa: {make: 'A02', decide: 'A03'},
  song_hide: {make: 'C08', decide: 'C09'}, song_clear: {make: 'C08', decide: 'C09'},
};
const SONG: ApprovalKind[] = ['song_hide', 'song_clear'];
type Target = {id: string; email: string; name: string; role: Role; status: string; totp_secret: string | null};
const byEmail = (env: Env, email: string) => env.DB.prepare('SELECT id, email, name, role, status, totp_secret FROM staff WHERE email = ?').bind(email).first<Target>();
const roleText = (r: Role) => `${r} · ${ROLES[r].label}`;
const vnDay = (t: number) => new Date(t + 7 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('/');

function lines(kind: ApprovalKind, p: Payload): [string, string][] {
  const out: [string, string][] = [];
  if (p.name) out.push(['Tên', p.name]);
  if (p.role) {
    out.push(['Vai trò', roleText(p.role)]);
    out.push(['Quyền được có', p.role === 'AD' ? 'Mọi quyền, gồm duyệt và gửi lệnh hoàn không giới hạn số tiền' : permsOf(p.role).map(x => PERMS[x].label).join(' · ')]);
  }
  if (p.perm) out.push(['Ủy quyền', PERMS[p.perm].label]);
  if (p.limitVnd) out.push(['Trần mỗi khoản', `${p.limitVnd.toLocaleString('vi-VN')}₫`]);
  if (p.expiresAt) out.push(['Hết hạn', vnDay(p.expiresAt)]);
  if (kind === 'role') out.push(['Khi đổi vai trò', 'Thu hồi ủy quyền và phiên cũ, trả việc đang giữ về hàng chờ']);
  return out;
}
const canDecide = (s: Staff, r: Raw) => ['pending', 'applying'].includes(r.status) && r.created_by !== s.id && r.target !== s.email && has(s, RULE[r.kind].decide);
const toView = (r: Raw, s: Staff, names: Map<string, string>): ApprovalView => ({
  id: r.id, kind: r.kind, target: r.target, lines: lines(r.kind, JSON.parse(r.payload)), reason: r.reason, createdBy: names.get(r.created_by) ?? '(đã rời)', createdAt: r.created_at,
  status: r.status, decidedBy: r.decided_by ? (names.get(r.decided_by) ?? '(đã rời)') : null, canDecide: canDecide(s, r),
});
/** De nghi ma nguoi nay duoc thay: lap duoc hoac duyet duoc loai do. */
export async function visibleApprovals(env: Env, s: Staff): Promise<ApprovalView[]> {
  const kinds = (Object.keys(RULE) as ApprovalKind[]).filter(k => has(s, RULE[k].make) || has(s, RULE[k].decide));
  if (!kinds.length) return [];
  const [{results}, names] = await Promise.all([
    env.DB.prepare(`SELECT * FROM approvals WHERE kind IN (${kinds.map(() => '?').join(',')}) ORDER BY status IN ('pending','applying') DESC, created_at DESC LIMIT 40`).bind(...kinds).all<Raw>(),
    staffNames(env),
  ]);
  return results.map(r => toView(r, s, names));
}
export async function listApprovals(c: Ctx) {
  return c.json(await visibleApprovals(c.env, c.get('staff')));
}

export async function createApproval(c: Ctx) {
  const b = await body(c);
  const kind = b.kind as ApprovalKind;
  if (typeof kind !== 'string' || !Object.hasOwn(RULE, kind)) throw new AdminError('Loại đề nghị không hợp lệ.');
  const s = c.get('staff');
  const target = SONG.includes(kind) ? oneLine(b.target, 40) : normEmail(b.target);
  await need(c, RULE[kind].make, `Lập đề nghị: ${APPROVAL_LABEL[kind]}`, target);
  const reason = multiLine(b.reason, 500);
  if (reason.length < 5) throw new AdminError('Ghi lý do của đề nghị.');
  const p: Payload = {};
  if (SONG.includes(kind)) {
    const hit = await c.env.DB.prepare('SELECT 1 FROM song_reports WHERE order_id = ?').bind(target).first();
    if (!hit) return refuse(c, 'C08', 'Đề nghị xử lý bài', target, 'Bài không bị báo cáo', HIDDEN, 404);
  } else {
    if (!isEmail(target)) throw new AdminError('Email chưa đúng định dạng.');
    if (target === s.email) return refuse(c, 'A02', 'Lập đề nghị cho chính mình', target, 'Tự cấp quyền', 'Không tự lập đề nghị cho chính mình.');
    const t = await byEmail(c.env, target);
    if (kind === 'invite') {
      if (t) throw new AdminError('Email này đã là nhân viên.', 409);
      p.name = cleanName(b.name);
      if (p.name.length < 2) throw new AdminError('Nhập tên nhân viên.');
    } else if (!t) throw new AdminError('Không có nhân viên này.', 404);
    if (kind === 'invite' || kind === 'role') {
      if (!isRole(b.role)) throw new AdminError('Chọn vai trò.');
      if (t?.role === b.role) throw new AdminError('Nhân viên đang giữ vai trò này.', 409);
      p.role = b.role;
    }
    if (kind === 'unlock' && t!.status !== 'locked') throw new AdminError('Tài khoản này không bị khoá.', 409);
    if (kind === 'reset_mfa' && !t!.totp_secret) throw new AdminError('Nhân viên này chưa kích hoạt mã ứng dụng.', 409);
    if (kind === 'delegate') {
      if (!isPerm(b.perm) || !delegable(t!.role).includes(b.perm)) throw new AdminError('Vai trò này không nhận được ủy quyền đó.');
      p.perm = b.perm;
      const until = Number(b.expiresAt);
      if (!Number.isSafeInteger(until) || until < Date.now() + 3600_000 || until > Date.now() + 366 * DAY) throw new AdminError('Ngày hết hạn phải trong vòng một năm tới.');
      p.expiresAt = until;
      if (b.perm === 'F06' || b.perm === 'F07') {
        const limit = Number(b.limitVnd);
        if (!Number.isSafeInteger(limit) || limit <= 0) throw new AdminError('Nhập trần tiền mỗi khoản hoàn.');
        p.limitVnd = limit;
      }
    }
  }
  const id = uid('dn');
  const r = await c.env.DB.prepare('INSERT OR IGNORE INTO approvals (id, kind, target, payload, reason, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, kind, target, JSON.stringify(p), reason, s.id, Date.now()).run();
  if (r.meta.changes !== 1) throw new AdminError('Đang có đề nghị cùng loại chờ duyệt cho mục này.', 409);
  await audit(c, {perm: RULE[kind].make, action: `Lập đề nghị: ${APPROVAL_LABEL[kind]}${p.role ? ` ${p.role}` : ''}${p.perm ? ` · ${PERMS[p.perm].label}` : ''}`, target});
  return c.json({ok: true});
}

/** Tra viec dang giu ve hang cho, thu hoi uy quyen va phien. */
const strip = (env: Env, id: string) => [
  env.DB.prepare('UPDATE staff_delegations SET revoked_at = ? WHERE staff_id = ? AND revoked_at IS NULL').bind(Date.now(), id),
  env.DB.prepare('DELETE FROM staff_sessions WHERE staff_id = ?').bind(id),
  env.DB.prepare("UPDATE claims SET assignee = NULL WHERE assignee = ? AND status != 'closed'").bind(id),
  env.DB.prepare('DELETE FROM order_assignments WHERE staff_id = ?').bind(id),
];

export async function decideApproval(c: Ctx) {
  const id = c.req.param('id') ?? '';
  const s = c.get('staff');
  const r = await c.env.DB.prepare('SELECT * FROM approvals WHERE id = ?').bind(id).first<Raw>();
  if (!r) return refuse(c, s.role === 'RT' ? 'C09' : 'A03', 'Duyệt đề nghị', id, 'Không có đề nghị', HIDDEN, 404);
  const perm = RULE[r.kind].decide;
  await need(c, perm, `Duyệt: ${APPROVAL_LABEL[r.kind]}`, r.target);
  if (r.created_by === s.id || r.target === s.email) return refuse(c, perm, `Duyệt: ${APPROVAL_LABEL[r.kind]}`, r.target, 'Người lập hoặc người hưởng quyền tự duyệt', 'Người lập hoặc người hưởng quyền không được duyệt.');
  const b = await body(c);
  const yes = b.decision === 'approve';
  if (!yes && b.decision !== 'reject') throw new AdminError('Chọn duyệt hoặc từ chối.');
  const reason = multiLine(b.reason, 500);
  if (!yes && reason.length < 5) throw new AdminError('Ghi lý do từ chối.');
  const now = Date.now();
  // Giu cho; 'applying' qua 2 phut la lan truoc chet giua chung, cho lam lai
  const lock = await c.env.DB.prepare("UPDATE approvals SET status = 'applying', decided_by = ?, decided_at = ?, decide_reason = ? WHERE id = ? AND created_by != ? AND (status = 'pending' OR (status = 'applying' AND decided_at < ?))")
    .bind(s.id, now, reason || null, id, s.id, now - 120_000).run();
  if (lock.meta.changes !== 1) throw new AdminError('Đề nghị này đã có người quyết định.', 409);
  try {
    const p = JSON.parse(r.payload) as Payload;
    const done = c.env.DB.prepare('UPDATE approvals SET status = ? WHERE id = ?').bind(yes ? 'approved' : 'rejected', id);
    let effects: D1PreparedStatement[] = [];
    if (yes && SONG.includes(r.kind)) {
      const row = await getRow(c.env, r.target);
      if (!row || (row.stage as string) === 'deleted') throw new AdminError('Bài này không còn.', 409);
      await applyAction(c.env, row, r.kind === 'song_hide' ? 'hide' : 'clear');
    } else if (yes && r.kind === 'invite') {
      effects = [c.env.DB.prepare("INSERT INTO staff (id, email, name, role, status, created_at) VALUES (?, ?, ?, ?, 'invited', ?)").bind(uid('nv'), r.target, p.name!, p.role!, now)];
    } else if (yes) {
      const t = await byEmail(c.env, r.target);
      if (!t) throw new AdminError('Không còn nhân viên này.', 409);
      if (r.kind === 'role') effects = [c.env.DB.prepare('UPDATE staff SET role = ? WHERE id = ?').bind(p.role!, t.id), ...strip(c.env, t.id)];
      if (r.kind === 'unlock') effects = [c.env.DB.prepare("UPDATE staff SET status = CASE WHEN totp_secret IS NULL THEN 'invited' ELSE 'active' END, lock_reason = NULL WHERE id = ?").bind(t.id)];
      if (r.kind === 'reset_mfa') effects = [c.env.DB.prepare("UPDATE staff SET totp_secret = NULL, status = CASE WHEN status = 'locked' THEN 'locked' ELSE 'invited' END WHERE id = ?").bind(t.id), c.env.DB.prepare('DELETE FROM staff_login WHERE email = ?').bind(t.email), c.env.DB.prepare('DELETE FROM staff_sessions WHERE staff_id = ?').bind(t.id)];
      if (r.kind === 'delegate') {
        // Vai tro co the da doi tu luc lap
        if (t.status === 'locked' || !delegable(t.role).includes(p.perm!)) throw new AdminError('Vai trò của nhân viên đã đổi, đề nghị này không còn phù hợp.', 409);
        if (p.expiresAt! <= now) throw new AdminError('Thời hạn trong đề nghị đã qua.', 409);
        effects = [
          c.env.DB.prepare('UPDATE staff_delegations SET revoked_at = ? WHERE staff_id = ? AND perm = ? AND revoked_at IS NULL').bind(now, t.id, p.perm!),
          c.env.DB.prepare('INSERT INTO staff_delegations (id, staff_id, perm, limit_vnd, starts_at, expires_at, approval_id) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(uid('uq'), t.id, p.perm!, p.limitVnd ?? null, now, p.expiresAt!, id),
        ];
      }
    }
    await audit(c, {perm, action: `${yes ? 'Duyệt' : 'Từ chối'}: ${APPROVAL_LABEL[r.kind]}${p.role ? ` ${p.role}` : ''}${p.perm ? ` · ${PERMS[p.perm].label}` : ''}`, target: r.target});
    await c.env.DB.batch([...effects, done]);
    const cred = staffSmtp(c.env);
    if (yes && r.kind === 'invite' && cred) {
      c.executionCtx.waitUntil(sendGmailSmtp({
        ...cred, recipient: r.target, fromName: 'Solsong Admin', subject: 'Bạn được mời vào Solsong Admin',
        text: `Chào ${p.name},\n\nBạn được cấp tài khoản Solsong Admin, vai trò ${ROLES[p.role!].label}.\nĐăng nhập bằng email này tại ${appOrigin(c.env)}/admin và chuẩn bị một ứng dụng xác thực (Google Authenticator, 1Password…).`,
      }).catch(e => console.error('admin_invite_mail_failed', e instanceof Error ? e.message : String(e))));
    }
  } catch (e) {
    await c.env.DB.prepare("UPDATE approvals SET status = 'pending', decided_by = NULL, decided_at = NULL, decide_reason = NULL WHERE id = ? AND status = 'applying'").bind(id).run();
    throw e;
  }
  return c.json({ok: true});
}

// ── Nhan vien ──
export async function listStaff(c: Ctx) {
  await need(c, 'A01', 'Xem nhân sự');
  const now = Date.now();
  const [st, dl] = await Promise.all([
    c.env.DB.prepare('SELECT s.id, s.email, s.name, s.role, s.status, s.totp_secret IS NOT NULL AS mfa, s.last_login_at, (SELECT COUNT(*) FROM staff_sessions x WHERE x.staff_id = s.id AND x.expires_at > ?) AS sessions FROM staff s ORDER BY s.status, s.name').bind(now)
      .all<{id: string; email: string; name: string; role: Role; status: StaffRow['status']; mfa: number; last_login_at: number | null; sessions: number}>(),
    c.env.DB.prepare('SELECT id, staff_id, perm, limit_vnd, expires_at FROM staff_delegations WHERE revoked_at IS NULL AND expires_at > ? ORDER BY expires_at').bind(now).all<{id: string; staff_id: string; perm: Perm; limit_vnd: number | null; expires_at: number}>(),
  ]);
  return c.json(st.results.map(r => ({
    id: r.id, email: r.email, name: r.name, role: r.role, status: r.status, mfa: !!r.mfa, lastLoginAt: r.last_login_at, sessions: r.sessions, self: r.id === c.get('staff').id,
    delegations: dl.results.filter(d => d.staff_id === r.id).map(d => ({id: d.id, perm: d.perm, limitVnd: d.limit_vnd, expiresAt: d.expires_at})),
  } satisfies StaffRow)));
}

/** Viec thu hoi lam ngay, khong cho duyet: khoa, dong phien, thu uy quyen. Mo lai thi phai duyet. */
export async function staffAction(c: Ctx) {
  const id = c.req.param('id') ?? '';
  const b = await body(c);
  const t = await c.env.DB.prepare('SELECT id, email, status FROM staff WHERE id = ?').bind(id).first<{id: string; email: string; status: string}>();
  await need(c, 'A04', 'Khoá hoặc thu hồi', t?.email ?? id);
  if (!t) throw new AdminError(HIDDEN, 404);
  if (t.id === c.get('staff').id) return refuse(c, 'A04', 'Khoá hoặc thu hồi', t.email, 'Tự thao tác trên tài khoản mình', 'Không thao tác trên tài khoản của chính mình.');
  const reason = multiLine(b.reason, 300);
  if (reason.length < 5) throw new AdminError('Ghi lý do.');
  if (b.action === 'lock') {
    await audit(c, {perm: 'A04', action: 'Khoá tài khoản', target: t.email, reason, from: t.status === 'active' ? 'hoạt động' : t.status === 'invited' ? 'chưa kích hoạt' : 'đã khoá', to: 'đã khoá'});
    await c.env.DB.batch([c.env.DB.prepare("UPDATE staff SET status = 'locked', lock_reason = ? WHERE id = ?").bind(reason, id), ...strip(c.env, id)]);
  } else if (b.action === 'sessions') {
    await audit(c, {perm: 'A04', action: 'Thu hồi mọi phiên', target: t.email, reason});
    await c.env.DB.prepare('DELETE FROM staff_sessions WHERE staff_id = ?').bind(id).run();
  } else if (b.action === 'delegation') {
    const r = await c.env.DB.prepare('UPDATE staff_delegations SET revoked_at = ? WHERE id = ? AND staff_id = ? AND revoked_at IS NULL').bind(Date.now(), oneLine(b.delegationId, 40), id).run();
    if (r.meta.changes !== 1) throw new AdminError('Ủy quyền này không còn hiệu lực.', 409);
    await audit(c, {perm: 'A04', action: 'Thu hồi ủy quyền', target: t.email, reason});
  } else throw new AdminError('Thao tác không hợp lệ.');
  return c.json({ok: true});
}

// ── Nhat ky ──
/** Loc nhat ky. "change": viec doi du lieu, bo cac lan mo xem va xuat tep. */
const AUDIT_F: Record<string, string> = {
  login: "perm IN ('LOGIN','ACCESS')",
  views: "perm = 'U02'",
  change: "result = 'allow' AND perm NOT IN ('LOGIN','ACCESS','U02') AND action NOT LIKE 'Mở nội dung%' AND action NOT LIKE 'Mở khiếu nại%' AND action NOT LIKE 'Mở chi tiết%' AND action NOT LIKE 'Mở ảnh%' AND action NOT LIKE 'Xem %' AND action NOT LIKE 'Xuất %'",
  deny: "result = 'deny'",
};
export async function auditLog(c: Ctx) {
  await need(c, 'A05', 'Xem nhật ký');
  // QT chi xem nhat ky truy cap va nhan su; KT xem het
  const mine = c.get('staff').role === 'QT' ? "(perm = 'LOGIN' OR perm LIKE 'A0%')" : '1';
  const f = c.req.query('f') ?? '';
  const who = oneLine(c.req.query('s'), 60);
  const before = Number(c.req.query('before')) || Date.now() + 1000;
  const [{results}, names] = await Promise.all([
    c.env.DB.prepare(`SELECT at, staff_name, role, perm, action, target, result, reason, old_value, new_value FROM staff_audit WHERE ${mine} AND ${Object.hasOwn(AUDIT_F, f) ? AUDIT_F[f] : '1'} AND (? = '' OR staff_id = ?) AND at < ? ORDER BY at DESC LIMIT 50`).bind(who, who, before)
      .all<{at: number; staff_name: string | null; role: string | null; perm: string; action: string; target: string | null; result: string; reason: string | null; old_value: string | null; new_value: string | null}>(),
    staffNames(c.env),
  ]);
  return c.json({
    rows: results.map(r => ({at: r.at, who: r.staff_name ?? '—', role: r.role, perm: r.perm, action: r.action, target: r.target, ok: r.result === 'allow', reason: r.reason, from: r.old_value, to: r.new_value})),
    staff: [...names].map(([id, name]) => ({id, name})),
  } satisfies AuditView);
}

// ── Bat thuong ──
type AlertRaw = {id: string; at: number; staff_id: string; detail: string; seen_by: string | null; seen_at: number | null; outcome: string | null};
export async function listAlerts(c: Ctx) {
  await need(c, 'A05', 'Xem cảnh báo bất thường');
  const s = c.get('staff');
  const [{results}, names] = await Promise.all([c.env.DB.prepare('SELECT * FROM staff_alerts ORDER BY seen_at IS NOT NULL, at DESC LIMIT 100').all<AlertRaw>(), staffNames(c.env)]);
  return c.json(results.map(r => ({
    id: r.id, at: r.at, what: r.detail, who: names.get(r.staff_id) ?? '(đã rời)', canLock: has(s, 'A04') && r.staff_id !== s.id,
    seen: r.seen_at ? `${r.outcome === 'locked' ? 'Đã khoá phiên' : 'Đã xem'} · ${names.get(r.seen_by ?? '') ?? '(đã rời)'}` : null,
  }) satisfies AlertRow));
}
export async function handleAlert(c: Ctx) {
  const id = c.req.param('id') ?? '';
  const lock = (await body(c)).how === 'lock';
  const perm = lock ? 'A04' : 'A05';
  await need(c, perm, 'Xử lý cảnh báo bất thường', id);
  const s = c.get('staff');
  const r = await c.env.DB.prepare('SELECT * FROM staff_alerts WHERE id = ?').bind(id).first<AlertRaw>();
  if (!r) throw new AdminError(HIDDEN, 404);
  if (r.staff_id === s.id) return refuse(c, perm, 'Xử lý cảnh báo bất thường', id, 'Cảnh báo về chính mình', 'Cảnh báo này về tài khoản của bạn, cần người khác xem.');
  const who = (await staffNames(c.env)).get(r.staff_id) ?? '(đã rời)';
  const u = await c.env.DB.prepare('UPDATE staff_alerts SET seen_by = ?, seen_at = ?, outcome = ? WHERE id = ? AND seen_at IS NULL').bind(s.id, Date.now(), lock ? 'locked' : 'seen', id).run();
  if (u.meta.changes !== 1) throw new AdminError('Cảnh báo này đã có người xem.', 409);
  await audit(c, {perm, action: lock ? 'Khoá phiên từ cảnh báo' : 'Đã xem cảnh báo', target: who, reason: r.detail});
  if (lock) await c.env.DB.prepare('DELETE FROM staff_sessions WHERE staff_id = ?').bind(r.staff_id).run();
  return listAlerts(c);
}

// ── Quyen rieng tu va noi dung ──
export async function songReports(c: Ctx) {
  await need(c, 'C08', 'Xem báo cáo bài hát');
  const s = c.get('staff');
  const [{results}, approvals] = await Promise.all([
    c.env.DB.prepare(`SELECT r.order_id, r.reason, r.note, r.reporter, r.created_at, o.share_code, o.removed_at, o.removed_by, o.report_cleared_at, o.stage
      FROM song_reports r JOIN orders o ON o.id = r.order_id ORDER BY r.created_at DESC LIMIT 300`)
      .all<{order_id: string; reason: string; note: string | null; reporter: string; created_at: number; share_code: string | null; removed_at: number | null; removed_by: string | null; report_cleared_at: number | null; stage: string}>(),
    visibleApprovals(c.env, s),
  ]);
  await audit(c, {perm: 'C08', action: 'Xem báo cáo bài hát'});
  const out: SongReportRow[] = [];
  for (const id of new Set(results.map(r => r.order_id))) {
    const all = results.filter(r => r.order_id === id);
    const o = all[0];
    const fresh = all.filter(r => r.created_at > (o.report_cleared_at ?? 0));
    const use = fresh.length ? fresh : all;
    const count = new Map<string, number>();
    for (const r of use) count.set(r.reason, (count.get(r.reason) ?? 0) + 1);
    out.push({
      orderId: id, reasons: [...count].map(([k, n]) => ({label: reportLabel(k), n})), notes: use.flatMap(r => (r.note ? [r.note] : [])).slice(0, 5), reporters: new Set(use.map(r => r.reporter)).size, lastAt: o.created_at, removed: !!o.removed_at,
      state: o.stage === 'deleted' ? {tone: 'none', text: 'Khách đã xoá'} : o.removed_by === 'team' ? {tone: 'none', text: 'Đã gỡ'} : o.removed_at ? {tone: 'warn', text: 'Tự gỡ tạm, chờ xem'} : fresh.length ? {tone: 'bad', text: 'Chờ xem'} : {tone: 'ok', text: 'Không vi phạm'},
      // Link nay ai co cung nghe duoc; dang go thi khong mo
      listenUrl: o.share_code && !o.removed_at ? `${appOrigin(c.env)}/s/${o.share_code}` : null,
      pending: approvals.find(a => a.target === id && ['pending', 'applying'].includes(a.status) && a.kind.startsWith('song_')) ?? null,
    });
  }
  return c.json(out);
}

export async function privacyQueue(c: Ctx) {
  await need(c, 'C06', 'Xem yêu cầu dữ liệu cá nhân');
  await audit(c, {perm: 'C06', action: 'Xem yêu cầu dữ liệu cá nhân'});
  const [del, exp] = await Promise.all([
    c.env.DB.prepare('SELECT email, delete_requested_at, delete_at FROM users WHERE delete_at IS NOT NULL ORDER BY delete_at LIMIT 100').all<{email: string; delete_requested_at: number | null; delete_at: number}>(),
    c.env.DB.prepare('SELECT email, created_at, downloads FROM data_exports ORDER BY created_at DESC LIMIT 50').all<{email: string; created_at: number; downloads: number}>(),
  ]);
  return c.json([
    ...del.results.map(r => ({customer: maskEmail(r.email), what: 'Xoá tài khoản', at: r.delete_requested_at ?? r.delete_at - 30 * DAY, dueAt: r.delete_at})),
    ...exp.results.map(r => ({customer: maskEmail(r.email), what: r.downloads ? 'Tải bản sao dữ liệu · đã tải' : 'Tải bản sao dữ liệu · chưa tải', at: r.created_at, dueAt: null})),
  ] satisfies PrivacyRow[]);
}
