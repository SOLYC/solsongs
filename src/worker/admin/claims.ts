// Xu ly khieu nai: nhan viec, ghi chu, tra loi khach, chuyen bo phan, dong. Noi dung khach viet chi mo cho nguoi phu trach vu viec.
import type {Badge, ClaimDetail, ClaimRow} from '../../shared/admin';
import {CLAIM_CLOSE} from '../../shared/admin';
import {CLAIM_KINDS, type ClaimKind} from '../../shared/claims';
import {sendGmailSmtp} from '../gmailSmtp';
import type {Env} from '../pipeline';
import {AdminError, audit, body, type Ctx, has, HIDDEN, maskEmail, multiLine, need, refuse, smtp, type Staff, staffNames, staffOf, uid} from './guard';

type Raw = {
  id: string; created_at: number; kind: ClaimKind; issue: string; name: string; email: string; user_email: string | null; order_ref: string | null; order_id: string | null;
  description: string; links: string | null; work: string | null; role: string | null; files: string | null; status: string; notify_status: string; ack_status: string;
  team: 'CS' | 'RT'; assignee: string | null; waiting_on: 'TC' | 'QV' | null; first_reply_at: number | null; closed_at: number | null;
};
const WAIT: Record<string, string> = {TC: 'Chờ Tài chính', QV: 'Chờ Vận hành'};
export function claimBadge(r: {status: string; waiting_on: string | null; assignee: string | null}): Badge {
  if (r.status === 'closed') return {tone: 'none', text: 'Đã đóng'};
  if (r.waiting_on) return {tone: 'warn', text: WAIT[r.waiting_on] ?? 'Đang chờ'};
  return r.assignee ? {tone: 'info', text: 'Đang xử lý'} : {tone: 'warn', text: 'Chưa nhận'};
}

/** Vu viec trong pham vi: AD, QV va DH thay het (khong noi dung), CS/RT thay hang cho cua phong va viec cua minh, TC chi viec dang cho TC. */
function scopeSql(s: Staff): {sql: string; args: string[]} {
  if (s.role === 'QV' || s.role === 'AD' || s.role === 'DH') return {sql: '1', args: []};
  if (s.role === 'CS' || s.role === 'RT') return {sql: '(team = ? AND (assignee IS NULL OR assignee = ?))', args: [s.role, s.id]};
  if (s.role === 'TC') return {sql: "(waiting_on = 'TC' AND status != 'closed')", args: []};
  return {sql: '0', args: []};
}
const VIEWS: Record<string, string> = {
  mine: "status != 'closed' AND assignee = ?",
  new: "status != 'closed' AND assignee IS NULL",
  waiting: "status != 'closed' AND waiting_on IS NOT NULL",
  open: "status != 'closed'",
  closed: "status = 'closed'",
};
/** AD lam thay duoc moi bo phan; vai tro khac chi viec cua bo phan minh. */
const actsFor = (s: Staff, unit: string | null) => !!unit && (s.role === 'AD' || s.role === unit);
const seeList = (s: Staff) => has(s, 'C01') || has(s, 'C05');

function toRow(r: Raw, s: Staff, names: Map<string, string>): ClaimRow {
  return {
    id: r.id, createdAt: r.created_at, kind: CLAIM_KINDS[r.kind]?.label ?? r.kind, issue: r.issue, orderId: r.order_id, assignee: r.assignee ? (names.get(r.assignee) ?? '(đã rời)') : null,
    status: claimBadge(r), firstReplyAt: r.first_reply_at, closed: r.status === 'closed', mine: r.assignee === s.id,
    canTake: !r.assignee && r.status !== 'closed' && has(s, 'C03') && actsFor(s, r.team),
  };
}

export async function listClaims(c: Ctx) {
  const s = c.get('staff');
  if (!seeList(s)) await need(c, 'C01', 'Xem khiếu nại');
  const scope = scopeSql(s);
  const v = c.req.query('f') ?? 'mine';
  const view = VIEWS[v] ? v : 'open';
  const names = await staffNames(c.env);
  const args = (k: string) => [...scope.args, ...(k === 'mine' ? [s.id] : [])];
  const [rows, ...counts] = await c.env.DB.batch<Raw & {n: number}>([
    c.env.DB.prepare(`SELECT * FROM claims WHERE ${scope.sql} AND ${VIEWS[view]} ORDER BY ${view === 'closed' ? 'closed_at DESC' : 'created_at'} LIMIT 100`).bind(...args(view)),
    ...Object.keys(VIEWS).map(k => c.env.DB.prepare(`SELECT COUNT(*) AS n FROM claims WHERE ${scope.sql} AND ${VIEWS[k]}`).bind(...args(k))),
  ]);
  return c.json({rows: rows.results.map(r => toRow(r, s, names)), counts: Object.fromEntries(Object.keys(VIEWS).map((k, i) => [k, counts[i].results[0].n]))});
}

async function load(c: Ctx, action: string, perm: 'C01' | 'C03' | 'C04' | 'C05' | 'O03' = 'C01'): Promise<Raw> {
  const id = c.req.param('id') ?? '';
  const s = c.get('staff');
  if (perm !== 'C01' || !seeList(s)) await need(c, perm, action, id);
  const scope = scopeSql(s);
  const r = await c.env.DB.prepare(`SELECT * FROM claims WHERE id = ? AND ${scope.sql}`).bind(id, ...scope.args).first<Raw>();
  return r ?? refuse(c, perm, action, id, 'Không có hoặc ngoài phạm vi', HIDDEN, 404);
}
/** Lam viec tren vu viec: phai la nguoi dang phu trach. */
async function loadMine(c: Ctx, action: string, open = true): Promise<Raw> {
  const r = await load(c, action, 'C04');
  if (r.assignee !== c.get('staff').id) return refuse(c, 'C04', action, r.id, 'Không phải người phụ trách', 'Chỉ người phụ trách vụ việc làm được việc này.');
  if (open && r.status === 'closed') throw new AdminError('Vụ việc đã đóng. Mở lại trước khi xử lý tiếp.', 409);
  return r;
}

const mail = (v: string): Badge => (v === 'sent' ? {tone: 'ok', text: 'Đã gửi'} : v === 'failed' ? {tone: 'bad', text: 'Gửi lỗi'} : {tone: 'none', text: v === 'skipped' ? 'Chưa cấu hình email' : 'Chờ gửi'});

async function detail(c: Ctx, id: string) {
  const s = c.get('staff');
  const [r, ev, names] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM claims WHERE id = ?').bind(id).first<Raw>(),
    c.env.DB.prepare('SELECT * FROM claim_events WHERE claim_id = ? ORDER BY at').bind(id).all<{at: number; staff_id: string; type: string; body: string | null; mail_status: string | null}>(),
    staffNames(c.env),
  ]);
  if (!r) throw new AdminError(HIDDEN, 404);
  const mine = r.assignee === s.id && has(s, 'C04');
  const open = r.status !== 'closed';
  let files: {name: string}[] = [];
  try {
    files = JSON.parse(r.files ?? '[]') ?? [];
  } catch {}
  return {
    ...toRow(r, s, names), team: r.team,
    customer: r.email ? maskEmail(r.email) : '(đã xoá)', accountMatch: !!r.user_email && r.user_email === r.email, mails: {ack: mail(r.ack_status), notify: mail(r.notify_status)},
    description: mine ? r.description : null, orderRef: mine ? r.order_ref : null, links: mine ? r.links : null, work: mine ? r.work : null, role: mine ? r.role : null,
    files: mine ? files.map((f, i) => ({name: f.name, url: `/api/admin/claims/${r.id}/files/${i}`})) : [],
    // Nguoi khac chi thay phan duoc chuyen cho ho va ket qua tra lai
    events: ev.results.filter(e => mine || !['note', 'reply', 'close'].includes(e.type)).map(e => ({at: e.at, who: names.get(e.staff_id) ?? '(đã rời)', type: e.type, body: e.body, mail: e.mail_status ? mail(e.mail_status) : null})),
    can: {
      take: !r.assignee && open && has(s, 'C03') && actsFor(s, r.team), work: mine,
      result: open && actsFor(s, r.waiting_on) && has(s, 'C05'), assign: open && has(s, 'O03'),
    },
    staff: has(s, 'O03') ? await staffOf(c.env, [r.team, 'AD']) : [],
  } satisfies ClaimDetail;
}

export async function claimDetail(c: Ctx) {
  const r = await load(c, 'Mở khiếu nại');
  await audit(c, {perm: r.assignee === c.get('staff').id ? 'C04' : 'C01', action: r.assignee === c.get('staff').id ? 'Mở nội dung khiếu nại' : 'Mở khiếu nại (không nội dung)', target: r.id});
  return c.json(await detail(c, r.id));
}

export async function claimFile(c: Ctx) {
  const r = await loadMine(c, 'Mở ảnh đính kèm', false);
  const n = c.req.param('n') ?? '';
  if (!/^[0-9]$/.test(n)) throw new AdminError(HIDDEN, 404);
  const {value, metadata} = await c.env.BLOBS.getWithMetadata<{type?: string}>(`claim/${r.id}/${n}`, 'arrayBuffer');
  if (!value) throw new AdminError(HIDDEN, 404);
  await audit(c, {perm: 'C04', action: `Mở ảnh đính kèm ${Number(n) + 1}`, target: r.id});
  return new Response(value, {headers: {'Content-Type': metadata?.type?.startsWith('image/') ? metadata.type : 'application/octet-stream', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox"}});
}

const event = (env: Env, id: string, s: Staff, type: string, text: string | null = null, mailStatus: string | null = null) =>
  env.DB.prepare('INSERT INTO claim_events (id, claim_id, at, staff_id, type, body, mail_status) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(uid('ce'), id, Date.now(), s.id, type, text, mailStatus);

export async function takeClaim(c: Ctx) {
  const r = await load(c, 'Nhận khiếu nại', 'C03');
  const s = c.get('staff');
  if (!actsFor(s, r.team)) return refuse(c, 'C03', 'Nhận khiếu nại', r.id, 'Khác bộ phận');
  const u = await c.env.DB.prepare("UPDATE claims SET assignee = ?, status = 'open' WHERE id = ? AND assignee IS NULL AND team = ? AND status != 'closed'").bind(s.id, r.id, r.team).run();
  if (u.meta.changes !== 1) throw new AdminError('Vụ việc này vừa có người khác nhận.', 409);
  await audit(c, {perm: 'C03', action: 'Nhận khiếu nại', target: r.id});
  await event(c.env, r.id, s, 'take').run();
  return c.json(await detail(c, r.id));
}

export async function assignClaim(c: Ctx) {
  const r = await load(c, 'Phân công khiếu nại', 'O03');
  const b = await body(c);
  const pick = (await staffOf(c.env, [r.team, 'AD'])).find(x => x.id === b.staffId);
  if (!pick) throw new AdminError('Chọn nhân viên đúng phòng đang hoạt động.');
  if (r.status === 'closed') throw new AdminError('Vụ việc đã đóng.', 409);
  const s = c.get('staff');
  await audit(c, {perm: 'O03', action: `Giao cho ${pick.name}`, target: r.id});
  await c.env.DB.batch([c.env.DB.prepare("UPDATE claims SET assignee = ?, status = 'open' WHERE id = ?").bind(pick.id, r.id), event(c.env, r.id, s, 'assign', pick.name)]);
  return c.json(await detail(c, r.id));
}

const esc = (t: string) => t.replace(/[&<>"]/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[ch]!);

export async function claimAction(c: Ctx) {
  const b = await body(c);
  const type = String(b.type);
  const s = c.get('staff');
  const text = multiLine(b.text, 4000);

  if (type === 'result') {
    const r = await load(c, 'Trả kết quả tra soát', 'C05');
    if (!actsFor(s, r.waiting_on)) throw new AdminError('Vụ việc này không chờ bộ phận của bạn.', 409);
    if (text.length < 5) throw new AdminError('Ghi kết quả để người phụ trách trả lời khách.');
    await audit(c, {perm: 'C05', action: 'Trả kết quả tra soát', target: r.id});
    await c.env.DB.batch([c.env.DB.prepare('UPDATE claims SET waiting_on = NULL WHERE id = ? AND waiting_on = ?').bind(r.id, r.waiting_on), event(c.env, r.id, s, 'result', text)]);
    // Tai chinh khong con thay vu viec sau khi tra ket qua
    return s.role === 'TC' ? c.json({done: true}) : c.json(await detail(c, r.id));
  }

  const r = await loadMine(c, 'Xử lý khiếu nại', type !== 'reopen');
  if (type === 'note') {
    if (text.length < 2) throw new AdminError('Nhập nội dung ghi chú.');
    await audit(c, {perm: 'C04', action: 'Ghi chú nội bộ', target: r.id});
    await event(c.env, r.id, s, 'note', text).run();
  } else if (type === 'reply') {
    if (text.length < 10) throw new AdminError('Nhập nội dung trả lời (ít nhất 10 ký tự).');
    if (!r.email) throw new AdminError('Khách đã xoá tài khoản nên không còn địa chỉ để trả lời.', 409);
    await audit(c, {perm: 'C04', action: 'Trả lời khách', target: r.id});
    const cred = smtp(c.env);
    let status = 'skipped';
    if (cred) {
      const full = `Chào ${r.name},\n\n${text}\n\nMã khiếu nại: ${r.id}\nSolsong · support@solsong.ai`;
      status = await sendGmailSmtp({
        ...cred, recipient: r.email, fromName: 'Solsong', replyTo: c.env.CLAIMS_EMAIL?.trim() || 'support@solsong.ai', subject: `Phản hồi khiếu nại ${r.id}`, text: full,
        html: `<!doctype html><html lang="vi"><body style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#221a33">${esc(full).replace(/\n/g, '<br>')}</body></html>`,
      }).then(() => 'sent', () => 'failed');
    }
    await c.env.DB.batch([
      event(c.env, r.id, s, 'reply', text, status),
      ...(status === 'sent' ? [c.env.DB.prepare('UPDATE claims SET first_reply_at = COALESCE(first_reply_at, ?) WHERE id = ?').bind(Date.now(), r.id)] : []),
    ]);
  } else if (type === 'transfer') {
    const to = String(b.to);
    if (!['TC', 'QV', 'RT', 'CS'].includes(to) || to === r.team) throw new AdminError('Chọn bộ phận nhận.');
    if (text.length < 5) throw new AdminError('Ghi lý do chuyển và việc cần làm (không chép thư của khách).');
    await audit(c, {perm: 'C04', action: `Chuyển ${to}`, target: r.id});
    const set = to === 'TC' || to === 'QV'
      ? c.env.DB.prepare('UPDATE claims SET waiting_on = ? WHERE id = ?').bind(to, r.id)
      : c.env.DB.prepare('UPDATE claims SET team = ?, assignee = NULL, waiting_on = NULL WHERE id = ?').bind(to, r.id);
    await c.env.DB.batch([set, event(c.env, r.id, s, 'transfer', `${to}: ${text}`)]);
    if (to === 'RT' || to === 'CS') return c.json({done: true});
  } else if (type === 'close') {
    const result = CLAIM_CLOSE.find(x => x === b.result);
    if (!result) throw new AdminError('Chọn kết quả.');
    if (r.waiting_on) throw new AdminError('Vụ việc đang chờ bộ phận khác, chưa đóng được.', 409);
    await audit(c, {perm: 'C04', action: `Đóng: ${result}`, target: r.id});
    await c.env.DB.batch([c.env.DB.prepare("UPDATE claims SET status = 'closed', closed_at = ? WHERE id = ?").bind(Date.now(), r.id), event(c.env, r.id, s, 'close', text ? `${result}. ${text}` : result)]);
  } else if (type === 'reopen') {
    if (r.status !== 'closed') throw new AdminError('Vụ việc đang mở.', 409);
    await audit(c, {perm: 'C04', action: 'Mở lại', target: r.id});
    await c.env.DB.batch([c.env.DB.prepare("UPDATE claims SET status = 'open', closed_at = NULL WHERE id = ?").bind(r.id), event(c.env, r.id, s, 'reopen', text || null)]);
  } else throw new AdminError('Thao tác không hợp lệ.');
  return c.json(await detail(c, r.id));
}
