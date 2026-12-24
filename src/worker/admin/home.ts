// Trang chu theo vai tro (muc 05-12 cua thiet ke). Khoi chua co nguon du lieu tra src = null, khong tra so 0.
import type {HomeBlock, HomeTask, HomeView, Role} from '../../shared/admin';
import {REFUND_LABEL} from '../../shared/admin';
import {paymentConfig} from '../payment';
import {readBoard} from '../../shared/health';
import {loadBoard} from '../health';
import type {Env} from '../pipeline';
import {claimBadge} from './claims';
import {type Ctx, has, need, type Staff} from './guard';
import {FAILED, MAKING, UNDELIVERED, undeliveredRows} from './orders';
import {moneyKpis, payCounts, periodDays, periodStart, refundViews} from './payments';
import {visibleApprovals} from './staff';
import {APPROVAL_LABEL} from '../../shared/admin';

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const vnd = (n: number) => `${n.toLocaleString('vi-VN')}₫`;
const k = (v: number | string, l: string) => ({v: typeof v === 'number' ? v.toLocaleString('vi-VN') : v, l});
const dur = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)} giây` : ms < HOUR ? `${Math.floor(ms / 60_000)}′${String(Math.round((ms % 60_000) / 1000)).padStart(2, '0')}″` : `${Math.round(ms / HOUR)} giờ`);
const ago = (t: number | null | undefined) => (t ? (Date.now() - t < HOUR ? `${Math.max(1, Math.round((Date.now() - t) / 60_000))} phút` : Date.now() - t < 2 * DAY ? `${Math.round((Date.now() - t) / HOUR)} giờ` : `${Math.round((Date.now() - t) / DAY)} ngày`) : '—');
const none = (code: string, name: string, note: string): HomeBlock => ({code, name, src: null, note});
const one = async <T extends object>(env: Env, sql: string, ...args: unknown[]) => (await env.DB.prepare(sql).bind(...args).first<T>())!;

async function revenueBars(env: Env, days: number) {
  const n = Math.max(7, days);
  const from = periodStart(n);
  const {results} = await env.DB.prepare('SELECT CAST((paid_at - ?) / 86400000 AS INTEGER) AS d, SUM(amount_vnd) AS v FROM payment_attempts WHERE paid_at >= ? GROUP BY d').bind(from, from).all<{d: number; v: number}>();
  return Array.from({length: n}, (_, i) => ({label: new Date(from + i * DAY + 7 * HOUR).toISOString().slice(8, 10), v: results.find(r => r.d === i)?.v ?? 0}));
}
const production = (env: Env) =>
  one<{lyrics: number; music: number; failed: number; oldest: number | null}>(env, `SELECT SUM(o.stage = 'lyrics') AS lyrics, SUM(o.stage IN ('producer','voice')) AS music, SUM(${FAILED} AND o.updated_at > ?) AS failed,
    MIN(CASE WHEN ${MAKING} THEN o.created_at END) AS oldest FROM orders o WHERE ${MAKING} OR o.updated_at > ?`, Date.now() - DAY, Date.now() - DAY);
const claimStats = (env: Env, where: string, ...args: unknown[]) =>
  one<{open: number; free: number; waiting: number; late: number; oldest: number | null}>(env, `SELECT COUNT(*) AS open, COALESCE(SUM(assignee IS NULL), 0) AS free, COALESCE(SUM(waiting_on IS NOT NULL), 0) AS waiting,
    COALESCE(SUM(first_reply_at IS NULL AND created_at < ${Date.now() - 12 * HOUR}), 0) AS late, MIN(created_at) AS oldest FROM claims WHERE status != 'closed' AND ${where}`, ...args);
const claimTasks = async (env: Env, where: string, ...args: unknown[]): Promise<HomeTask[]> =>
  (await env.DB.prepare(`SELECT id, issue, status, waiting_on, assignee, created_at FROM claims WHERE status != 'closed' AND ${where} ORDER BY created_at LIMIT 8`).bind(...args).all<{id: string; issue: string; status: string; waiting_on: string | null; assignee: string | null; created_at: number}>())
    .results.map(r => ({tone: claimBadge(r).tone, tag: 'Khiếu nại', title: r.id, sub: `${r.issue} · ${claimBadge(r).text}`, at: r.created_at, go: `claims/${r.id}`}));

type Part = {tasks: HomeTask[]; blocks: HomeBlock[]};
const ORDER_SRC = 'orders, payment_attempts, entitlements';

const BUILD: Record<Role, (env: Env, s: Staff, days: number) => Promise<Part>> = {
  /** Gop tu trang chu cac bo phan, chi giu khoi co so lieu toan he thong (khong lay khoi "cua toi"). */
  async AD(env, s, days) {
    const [dh, qv, tc, qt, rt, mine] = await Promise.all([BUILD.DH(env, s, days), BUILD.QV(env, s, days), BUILD.TC(env, s, days), BUILD.QT(env, s, days), BUILD.RT(env, s, days), claimTasks(env, 'assignee = ?', s.id)]);
    const all = [dh, qv, tc, qt, rt].flatMap(p => p.blocks);
    // Duyet da co o DH; mot vu viec co the vua cho bo phan vua cua minh: giu mot dong
    const tasks = [...dh.tasks, ...qv.tasks, ...tc.tasks, ...qt.tasks, ...mine];
    return {
      tasks: tasks.filter((t, i) => t.tag !== 'Khiếu nại' || tasks.findIndex(x => x.go === t.go) === i),
      blocks: ['DH1', 'DH3', 'DH4', 'DH5', 'QV1', 'QV2', 'QV3', 'TC3', 'TC4', 'RT2', 'RT4', 'QT1'].map(code => all.find(b => b.code === code)!),
    };
  },
  async QV(env) {
    const [rows, n, p, cl, wait, t] = await Promise.all([
      undeliveredRows(env, 5),
      one<{n: number; free: number}>(env, `SELECT COUNT(*) AS n, COALESCE(SUM(NOT EXISTS (SELECT 1 FROM order_assignments a WHERE a.order_id = o.id)), 0) AS free FROM orders o WHERE ${UNDELIVERED}`),
      production(env), claimStats(env, '1'), claimStats(env, "waiting_on = 'QV'"), claimTasks(env, "(waiting_on = 'QV' OR assignee IS NULL)"),
    ]);
    return {
      tasks: [...rows.filter(r => !r.assignee).map(r => ({tone: r.tone, tag: 'Đã trả, chưa nhận', title: r.id, sub: `${r.text} · chưa phân công`, at: r.at, go: `orders/${r.id}`})), ...t],
      blocks: [
        {code: 'QV1', name: 'Đã trả, chưa nhận', src: ORDER_SRC, kpis: [k(n.n, 'đơn đang chờ'), k(ago(rows[0]?.at), 'chờ lâu nhất'), k(n.free, 'chưa phân công')], rows: rows.map(r => ({id: r.id, text: r.text, at: r.at})), go: 'orders?f=undelivered'},
        {code: 'QV2', name: 'Sản xuất', src: 'orders', kpis: [k(p.lyrics ?? 0, 'đang viết lời'), k(p.music ?? 0, 'đang thu'), k(p.failed ?? 0, 'lỗi trong 24 giờ'), k(ago(p.oldest), 'chờ lâu nhất')], go: 'orders?f=making'},
        {code: 'QV3', name: 'Năng lực hỗ trợ', src: 'claims', kpis: [k(cl.open, 'khiếu nại mở'), k(cl.free, 'chưa nhận'), k(cl.late, 'quá 12 giờ chưa trả lời')], note: 'Tính giờ đồng hồ; lịch giờ làm việc chưa chốt.', go: 'claims?f=open'},
        none('QV4', 'Sự cố', 'Chưa có hồ sơ sự cố.'),
        {code: 'QV5', name: 'Chờ vận hành', src: 'claims', kpis: [k(wait.open, 'khiếu nại chờ kết quả'), k(ago(wait.oldest), 'chờ lâu nhất')], note: 'Bù lượt chưa làm ở giai đoạn này.', go: 'claims?f=waiting'},
      ],
    };
  },
  async VH(env, s) {
    const mine = 'o.id IN (SELECT order_id FROM order_assignments WHERE staff_id = ?)';
    const [rows, r] = await Promise.all([
      undeliveredRows(env, 8, s.id),
      one<{all: number; open: number; missing: number; failed: number; mail: number; ac: number}>(env, `SELECT COUNT(*) AS "all", COALESCE(SUM(${UNDELIVERED}), 0) AS open, COALESCE(SUM(${FAILED}), 0) AS failed,
        COALESCE(SUM(o.stage = 'ready' AND o.email_status IN ('failed','unconfigured')), 0) AS mail, COALESCE(SUM(json_extract(o.acoustic, '$.status') = 'failed'), 0) AS ac,
        COALESCE(SUM(${UNDELIVERED} AND o.stage = 'ready' AND COALESCE(json_extract(o.acoustic, '$.status'), 'ready') = 'ready'), 0) AS missing FROM orders o WHERE ${mine}`, s.id),
    ]);
    return {
      tasks: rows.map(x => ({tone: x.tone, tag: 'Đơn được giao', title: x.id, sub: x.text, at: x.at, go: `orders/${x.id}`})),
      blocks: [
        {code: 'VH1', name: 'Việc trong ca', src: 'order_assignments', kpis: [k(r.all, 'đơn được giao'), k(r.open, 'chưa giao đủ')], rows: rows.slice(0, 5).map(x => ({id: x.id, text: x.text, at: x.at})), go: 'orders'},
        {code: 'VH2', name: 'Quyền lợi', src: 'entitlements', kpis: [k(r.missing, 'đơn thiếu quyền')], go: 'orders?f=undelivered'},
        {code: 'VH3', name: 'Lỗi tạo', src: 'orders', kpis: [k(r.failed, 'đơn lỗi'), k(r.ac, 'acoustic lỗi')], go: 'orders?f=failed'},
        {code: 'VH4', name: 'Tệp và giao', src: 'orders', kpis: [k(r.mail, 'email chưa gửi được')], go: 'orders'},
        none('VH5', 'Chờ phản hồi', 'Chưa có chỗ ghi việc đang chờ nhà cung cấp.'),
      ],
    };
  },
  async TC(env, s, days) {
    const [m, bars, counts, refunds, wait, t, gap] = await Promise.all([
      moneyKpis(env, days), revenueBars(env, days), payCounts(env), refundViews(env, s), claimStats(env, "waiting_on = 'TC'"), claimTasks(env, "waiting_on = 'TC'"),
      one<{review: number}>(env, "SELECT COUNT(*) AS review FROM payment_attempts WHERE status = 'REVIEW_REQUIRED'"),
    ]);
    const act = refunds.filter(r => r.can.decide || r.can.send || r.can.confirm || r.status === 'returned');
    const over = refunds.filter(r => r.dueAt && r.dueAt < Date.now()).length;
    return {
      tasks: [...act.map(r => ({tone: REFUND_LABEL[r.status].tone, tag: r.can.decide ? 'Duyệt hoàn' : 'Hoàn tiền', title: r.id, sub: `${vnd(r.amount)} · ${REFUND_LABEL[r.status].text} · lập bởi ${r.createdBy}`, at: r.decidedAt ?? r.createdAt, go: `pay/${r.id}`})), ...t],
      blocks: [
        {code: 'TC1', name: 'Thu và hoàn', src: 'payment_attempts, refund_requests', kpis: [k(vnd(m.gross), 'thu'), k(vnd(m.refunded), 'hoàn đã xác nhận'), k(m.orders, 'đơn trả tiền')], bars, go: 'pay?f=paid'},
        {code: 'TC2', name: 'VNPAY', src: 'payment_attempts', kpis: [k(counts.paid, 'đã thu'), k(counts.pending, 'đang chờ'), k(counts.failed, 'không thành')], note: 'Tính từ đầu, không theo kỳ.', go: 'pay'},
        {code: 'TC3', name: 'Chênh lệch', src: 'payment_attempts, entitlements', kpis: [k(counts.check, 'cần xem'), k(gap.review, 'cần đối soát'), k(wait.open, 'khiếu nại chờ tra soát')], go: 'pay?f=check'},
        {code: 'TC4', name: 'Hoàn tiền', src: 'refund_requests', kpis: [k(refunds.filter(r => r.status === 'pending').length, 'chờ duyệt'), k(refunds.filter(r => ['sent', 'unknown'].includes(r.status)).length, 'chờ xác nhận'), k(over, 'quá 72 giờ')], go: 'pay'},
        none('TC5', 'Kết kỳ', 'Chưa có hoá đơn AI, hosting và phí cổng.'),
      ],
    };
  },
  async CS(env, s) {
    const mine = "team = 'CS' AND assignee = ?";
    const [m, q, t, x] = await Promise.all([
      claimStats(env, mine, s.id), claimStats(env, "team = 'CS' AND assignee IS NULL"), claimTasks(env, "team = 'CS' AND (assignee = ? OR assignee IS NULL)", s.id),
      one<{people: number; orders: number; refund: number; und: number}>(env, `SELECT COUNT(DISTINCT c.email) AS people, COUNT(DISTINCT c.order_id) AS orders, COALESCE(SUM(c.issue IN ('Muốn hoàn tiền','Bị trừ tiền 2 lần')), 0) AS refund,
        COALESCE(SUM(EXISTS (SELECT 1 FROM orders o WHERE o.id = c.order_id AND ${UNDELIVERED})), 0) AS und FROM claims c WHERE c.status != 'closed' AND c.team = 'CS' AND c.assignee = ?`, s.id),
    ]);
    return {
      tasks: t,
      blocks: [
        {code: 'CS1', name: 'Hộp thư', src: 'claims', kpis: [k(m.open, 'của tôi'), k(q.free, 'chưa ai nhận'), k(m.late, 'quá 12 giờ chưa trả lời')], note: 'Tính giờ đồng hồ; lịch giờ làm việc chưa chốt.', go: 'claims'},
        {code: 'CS2', name: 'Khách đang hỗ trợ', src: 'claims', kpis: [k(x.people, 'khách')], go: 'claims'},
        {code: 'CS3', name: 'Theo dõi đơn', src: ORDER_SRC, kpis: [k(x.orders, 'đơn liên quan'), k(x.und, 'chưa giao đủ')], go: 'orders'},
        {code: 'CS4', name: 'Yêu cầu đặc biệt', src: 'claims', kpis: [k(x.refund, 'liên quan tiền')], note: 'Bản quyền và dữ liệu cá nhân do RT nhận.', go: 'claims'},
        {code: 'CS5', name: 'Theo đến cùng', src: 'claims', kpis: [k(m.waiting, 'chờ bộ phận khác')], go: 'claims?f=waiting'},
      ],
    };
  },
  async DH(env, s, days) {
    const from = periodStart(days);
    const [m, bars, made, cost, u, ap] = await Promise.all([
      moneyKpis(env, days), revenueBars(env, days),
      env.DB.prepare('SELECT ready_at - created_at AS t FROM orders WHERE ready_at >= ? ORDER BY t LIMIT 5000').bind(from).all<{t: number}>(),
      one<{song: number; mv: number}>(env, 'SELECT (SELECT COALESCE(SUM(cost_usd), 0) FROM orders WHERE created_at >= ?) AS song, (SELECT COALESCE(SUM(cost_usd), 0) FROM mvs WHERE created_at >= ?) AS mv', from, from),
      one<{paid: number; open: number}>(env, `SELECT COUNT(*) AS paid, COALESCE(SUM(${UNDELIVERED}), 0) AS open FROM orders o WHERE o.stage != 'deleted' AND EXISTS (SELECT 1 FROM payment_attempts p WHERE p.order_id = o.id AND p.status IN ('PAID','PARTIALLY_REFUNDED'))`),
      visibleApprovals(env, s),
    ]);
    const wait = ap.filter(a => a.canDecide);
    const times = made.results.map(r => r.t);
    return {
      tasks: wait.map(a => ({tone: 'info' as const, tag: 'Duyệt quyền', title: a.target, sub: `${APPROVAL_LABEL[a.kind]} · lập bởi ${a.createdBy}`, at: a.createdAt, go: 'approvals'})),
      blocks: [
        {code: 'DH1', name: 'Dòng tiền', src: 'payment_attempts, refund_requests', kpis: [k(vnd(m.gross), 'thu'), k(vnd(m.net), 'thu sau hoàn'), k(m.orders, 'đơn trả tiền')], bars, note: 'Thu sau hoàn không phải lợi nhuận.'},
        none('DH2', 'Chuyển đổi', 'Chưa thu sự kiện hành vi. Cần chốt cách xin đồng ý và thời hạn lưu trước.'),
        {code: 'DH3', name: 'Trải nghiệm', src: ORDER_SRC, kpis: [k(u.paid ? `${Math.round(((u.paid - u.open) / u.paid) * 100)}%` : 'không áp dụng', 'đơn trả tiền đã giao đủ'), k(times.length ? dur(times[times.length >> 1]) : '—', 'tạo bài (trung vị)'), k(u.open, 'đã trả, chưa nhận')], note: times.length ? `Thời gian tạo tính trên ${times.length} bài có mốc.` : 'Chưa có bài nào có mốc thời gian trong kỳ.'},
        {code: 'DH4', name: 'Chi phí', src: 'orders, mvs', kpis: [k(`$${cost.song.toFixed(2)}`, 'RunningHub · bài hát'), k(`$${cost.mv.toFixed(2)}`, 'RunningHub · MV')], note: 'Chưa có số của OpenAI, Modal, Cloudflare.'},
        {code: 'DH5', name: 'Quyết định', src: 'approvals', kpis: [k(wait.length, 'chờ tôi duyệt')], go: 'approvals'},
      ],
    };
  },
  async QT(env, s) {
    const now = Date.now();
    const [st, dl, ses, bad, ap] = await Promise.all([
      one<{active: number; invited: number; locked: number}>(env, "SELECT COALESCE(SUM(status = 'active'), 0) AS active, COALESCE(SUM(status = 'invited'), 0) AS invited, COALESCE(SUM(status = 'locked'), 0) AS locked FROM staff"),
      env.DB.prepare('SELECT d.perm, d.expires_at, s.name FROM staff_delegations d JOIN staff s ON s.id = d.staff_id WHERE d.revoked_at IS NULL AND d.expires_at > ? ORDER BY d.expires_at').bind(now).all<{perm: string; expires_at: number; name: string}>(),
      one<{n: number}>(env, 'SELECT COUNT(*) AS n FROM staff_sessions WHERE expires_at > ?', now),
      one<{n: number}>(env, "SELECT COUNT(*) AS n FROM staff_audit WHERE perm = 'LOGIN' AND result = 'deny' AND at > ?", now - DAY),
      visibleApprovals(env, s),
    ]);
    const soon = dl.results.filter(d => d.expires_at < now + 14 * DAY);
    const open = ap.filter(a => a.status === 'pending');
    return {
      tasks: soon.map(d => ({tone: 'warn' as const, tag: 'Ủy quyền sắp hết', title: d.name, sub: `${d.perm} · hết hạn ${new Date(d.expires_at + 7 * HOUR).toISOString().slice(0, 10)}`, at: null, go: 'staff'})),
      blocks: [
        {code: 'QT1', name: 'Nhân sự', src: 'staff', kpis: [k(st.active, 'hoạt động'), k(st.invited, 'chưa kích hoạt'), k(st.locked, 'đã khoá')], go: 'staff'},
        {code: 'QT2', name: 'Đề nghị quyền', src: 'approvals', kpis: [k(open.length, 'chờ duyệt')], go: 'approvals'},
        {code: 'QT3', name: 'Ủy quyền', src: 'staff_delegations', kpis: [k(dl.results.length, 'đang hiệu lực'), k(soon.length, 'hết trong 14 ngày')], go: 'staff'},
        {code: 'QT4', name: 'Phiên truy cập', src: 'staff_sessions, staff_audit', kpis: [k(ses.n, 'phiên mở'), k(bad.n, 'lần nhập sai mã 24 giờ')], go: 'audit'},
        none('QT5', 'Bàn giao', 'Đổi vai trò hoặc khoá thì việc tự về hàng chờ; chưa có hồ sơ bàn giao.'),
      ],
    };
  },
  async RT(env, s) {
    const [cl, free, t, rp, pv, ap] = await Promise.all([
      claimStats(env, "team = 'RT' AND assignee = ?", s.id), claimStats(env, "team = 'RT' AND assignee IS NULL"), claimTasks(env, "team = 'RT' AND (assignee = ? OR assignee IS NULL)", s.id),
      one<{open: number; auto: number; team: number}>(env, `SELECT COALESCE(SUM(COALESCE(o.removed_by, '') != 'team'), 0) AS open, COALESCE(SUM(o.removed_by = 'auto'), 0) AS auto, COALESCE(SUM(o.removed_by = 'team'), 0) AS team
        FROM orders o WHERE o.stage != 'deleted' AND EXISTS (SELECT 1 FROM song_reports r WHERE r.order_id = o.id AND r.created_at > COALESCE(o.report_cleared_at, 0))`),
      one<{del: number; late: number; warn: number; exp: number}>(env, 'SELECT (SELECT COUNT(*) FROM users WHERE delete_at IS NOT NULL) AS del, (SELECT COUNT(*) FROM users WHERE delete_at < ?) AS late, (SELECT COUNT(*) FROM users WHERE inactive_warn > 0) AS warn, (SELECT COUNT(*) FROM data_exports) AS exp', Date.now() - HOUR),
      visibleApprovals(env, s),
    ]);
    return {
      tasks: [...ap.filter(a => a.canDecide).map(a => ({tone: 'warn' as const, tag: 'Duyệt', title: a.target, sub: `${APPROVAL_LABEL[a.kind]} · lập bởi ${a.createdBy}`, at: a.createdAt, go: 'reports'})), ...t],
      blocks: [
        {code: 'RT1', name: 'Vụ việc', src: 'claims', kpis: [k(cl.open, 'của tôi'), k(free.free, 'chưa ai nhận')], go: 'claims'},
        {code: 'RT2', name: 'Quyền dữ liệu', src: 'users, data_exports', kpis: [k(pv.del, 'chờ xoá tài khoản'), k(pv.exp, 'bản sao dữ liệu')], go: 'privacy'},
        none('RT3', 'Bằng chứng', 'Chưa có quy trình mở nội dung theo vụ việc.'),
        {code: 'RT4', name: 'Giới hạn và gỡ', src: 'song_reports, orders', kpis: [k(rp.open, 'bài chờ xem'), k(rp.auto, 'tự gỡ tạm'), k(rp.team, 'đã gỡ')], go: 'reports'},
        {code: 'RT5', name: 'Vòng đời dữ liệu', src: 'users', kpis: [k(pv.late, 'quá hạn xoá'), k(pv.warn, 'đã nhắc vì không hoạt động')], go: 'privacy'},
      ],
    };
  },
  async KT(env, _s, days) {
    const from = periodStart(days);
    const [r] = await Promise.all([
      one<{perm: number; refund: number; song: number; open: number; deny: number}>(env, `SELECT COALESCE(SUM(perm = 'A03'), 0) AS perm, COALESCE(SUM(perm = 'F06'), 0) AS refund, COALESCE(SUM(perm = 'C09'), 0) AS song,
        COALESCE(SUM(perm = 'C04' AND action LIKE 'Mở%'), 0) AS open, COALESCE(SUM(result = 'deny'), 0) AS deny FROM staff_audit WHERE at >= ?`, from),
    ]);
    return {
      tasks: [],
      blocks: [
        {code: 'KT1', name: 'Quyền và ủy quyền', src: 'staff_audit', kpis: [k(r.perm, 'quyết định về quyền')], go: 'audit'},
        {code: 'KT2', name: 'Quyết định', src: 'staff_audit', kpis: [k(r.refund, 'hoàn tiền'), k(r.song, 'gỡ hoặc giữ bài')], go: 'audit'},
        {code: 'KT3', name: 'Truy cập đặc biệt', src: 'staff_audit', kpis: [k(r.open, 'lần mở nội dung khiếu nại'), k(r.deny, 'lần bị từ chối')], go: 'audit?f=deny'},
        none('KT4', 'AI và xuất dữ liệu', 'Chưa có báo cáo AI và xuất tệp.'),
        none('KT5', 'Khắc phục', 'Chưa có hồ sơ kiến nghị.'),
      ],
    };
  },
};

export async function homeView(c: Ctx) {
  await need(c, 'R01', 'Mở trang chủ');
  const s = c.get('staff');
  const env = c.env;
  const [part, burst, board] = await Promise.all([
    BUILD[s.role](env, s, periodDays(c.req.query('days'))),
    one<{n: number}>(env, `SELECT COUNT(*) AS n FROM orders o WHERE ${FAILED} AND o.updated_at > ?`, Date.now() - HOUR),
    has(s, 'R02') ? loadBoard(env) : null,
  ]);
  const alerts: HomeView['alerts'] = [];
  if (board) {
    const {lost, bad, warn} = readBoard(board);
    const say = (l: typeof bad) => l.map(i => (i.note ? `${i.label}: ${i.note}` : i.label)).join('. ');
    if (lost) alerts.push({tone: 'p2', tag: 'Để ý', text: 'Hệ thống tự kiểm tra đang không báo về.', go: 'system'});
    else {
      if (bad.length) alerts.push({tone: 'p1', tag: 'Lỗi', text: say(bad), go: 'system'});
      if (warn.length) alerts.push({tone: 'p2', tag: 'Để ý', text: say(warn), go: 'system'});
    }
  }
  if (burst.n >= 3 && ['AD', 'QV', 'VH', 'CS', 'DH'].includes(s.role)) alerts.push({tone: 'p2', tag: 'P2', text: `${burst.n} đơn tạo bài bị lỗi trong 1 giờ qua.`});
  if (['AD', 'TC', 'QV', 'DH'].includes(s.role)) {
    const pay = paymentConfig(env as unknown as Record<string, unknown>);
    if (pay.simulated) alerts.push({tone: 'stale', tag: 'Môi trường', text: 'Thanh toán giả lập: khách bấm là mở khoá, không có tiền thật.'});
    else if (!pay.config) alerts.push({tone: 'p2', tag: 'VNPAY', text: 'Cổng thanh toán chưa bật được trên bản này: khách chưa trả tiền được, không tra soát và hoàn được.'});
    else if (env.VNPAY_ENV !== 'production') alerts.push({tone: 'stale', tag: 'Môi trường', text: 'VNPAY đang chạy sandbox: mọi số tiền là tiền thử.'});
  }
  part.tasks.sort((a, b) => ({bad: 0, warn: 1, info: 2, ok: 3, none: 4})[a.tone] - ({bad: 0, warn: 1, info: 2, ok: 3, none: 4})[b.tone] || (a.at ?? 0) - (b.at ?? 0));
  return c.json({tasks: part.tasks.slice(0, 10), taskTotal: part.tasks.length, blocks: part.blocks, alerts, at: Date.now()} satisfies HomeView);
}
