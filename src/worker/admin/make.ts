// San xuat: bang cong doan, video may nghi loi cho duyet, phien ban va tep.
import type {FileList, FileRow, HomeTask, MakeJob, MakeView, ReviewRow} from '../../shared/admin';
import type {Take} from '../../shared/catalog';
import {verdict} from '../../shared/singLab';
import type {Env, OrderRow} from '../pipeline';
import {getRow, sentTake} from '../pipeline';
import {advanceSing, decideReview, readState, reshootUsd, REVIEW_MAX_MS, reviewVideo, SingError} from '../singVideo';
import type {SlideState} from '../slideshow';
import {mockLogin} from './access';
import {AdminError, audit, body, type Ctx, HIDDEN, need, refuse, type Staff} from './guard';
import {DUE, errorClass, FAILED, MAKING, parse, scopeSql, SING_FAILED, SING_HELD} from './orders';

const LANE_MAX = 30;
/** Don loi chua ai tra tien chi hien trong chung nay, khong thi cot day mai. */
const FAILED_MS = 24 * 3600_000;
type Lane = {id: string; stage: string; error: string | null; at: number; due: number | null; ac: string | null; sing: string | null; done: number | null; clips: number | null; regen: number; slide: number};

export async function makeView(c: Ctx) {
  await need(c, 'M01', 'Xem sản xuất');
  const s = scopeSql(c.get('staff'));
  const REGEN = `(o.regens LIKE '%"status":"lyrics"%' OR o.regens LIKE '%"status":"running"%')`;
  const SLIDE = `(${['timing', 'uploading', 'rendering', 'saving'].map(x => `o.slideshow LIKE '%"status":"${x}"%'`).join(' OR ')})`;
  const sing = "json_extract(o.sing_video, '$.shoot.stage')";
  const shooting = `COALESCE(${sing}, 'ready') NOT IN ('ready','failed','review')`;
  const ac = "json_extract(o.acoustic, '$.status')";
  const lanes: [string, string, string, (r: Lane) => MakeJob['badge']][] = [
    ['Viết lời', "o.stage = 'lyrics'", 'o.created_at', () => ({tone: 'info', text: 'Đang viết'})],
    ['Tạo nhạc', `(o.stage IN ('producer','voice') OR (${FAILED} AND (o.updated_at > ${Date.now() - FAILED_MS} OR EXISTS (SELECT 1 FROM entitlements_all e WHERE e.order_id = o.id))) OR (o.stage = 'ready' AND ${REGEN}))`, `CASE WHEN ${MAKING} THEN o.created_at ELSE o.updated_at END`,
      r => (r.stage === 'failed' ? {tone: 'bad', text: `Lỗi: ${errorClass(r.error)}`} : {tone: 'info', text: r.stage === 'voice' ? 'Đang đổi giọng' : r.regen ? 'Đang tạo lại' : 'Đang thu'})],
    ['Thu acoustic', `(o.stage = 'ready' AND (${ac} IN ('running','failed') OR (${ac} IS NULL AND EXISTS (SELECT 1 FROM entitlements_all e WHERE e.order_id = o.id AND e.product_id = 'acoustic'))))`, `COALESCE(json_extract(o.acoustic, '$.submittedAt'), o.updated_at)`,
      r => (r.ac === 'failed' ? {tone: 'bad', text: 'Acoustic lỗi'} : r.ac ? {tone: 'info', text: 'Đang thu'} : {tone: 'warn', text: 'Chưa bắt đầu'})],
    ['Quay video', `(o.stage = 'ready' AND (${shooting} OR ${SING_FAILED} OR ${SLIDE}))`, `COALESCE(CASE WHEN ${shooting} OR ${SING_FAILED} THEN json_extract(o.sing_video, '$.shoot.startedAt') END, o.updated_at)`,
      r => (r.sing === 'failed' && !r.slide ? {tone: 'bad', text: 'Quay lỗi'} : r.sing === 'shoot' ? {tone: 'info', text: `Quay ${r.done}/${r.clips} đoạn`} : r.sing && r.sing !== 'ready' && r.sing !== 'failed' && r.sing !== 'review' ? {tone: 'info', text: r.sing === 'join' || r.sing === 'save' ? 'Đang ghép' : 'Đang chuẩn bị'} : {tone: 'info', text: 'Dựng video ảnh'})],
    ['Chờ kiểm duyệt', `(o.stage = 'ready' AND ${SING_HELD})`, "json_extract(o.sing_video, '$.shoot.review.at')", () => ({tone: 'warn', text: 'Máy nghi lệch miệng'})],
  ];
  const res = await c.env.DB.batch<Lane & {total: number}>(lanes.map(([, where, at]) => c.env.DB.prepare(`SELECT o.id, o.stage, o.error, ${at} AS at, ${DUE} AS due, ${ac} AS ac, ${sing} AS sing, ${REGEN} AS regen, ${SLIDE} AS slide,
      (SELECT SUM(json_extract(x.value, '$.clip') IS NOT NULL) FROM json_each(o.sing_video, '$.shoot.cams') x) AS done, json_array_length(o.sing_video, '$.shoot.cams') AS clips, COUNT(*) OVER () AS total
    FROM orders o WHERE ${where} AND ${s.sql} ORDER BY at LIMIT ${LANE_MAX}`).bind(...s.args)));
  return c.json({lanes: lanes.map(([name, , , badge], i) => ({name, total: res[i].results[0]?.total ?? 0, jobs: res[i].results.map(r => ({id: r.id, at: r.at, dueAt: r.due, badge: badge(r)}))}))} satisfies MakeView);
}

// ── Kiem duyet ──
type Held = Pick<OrderRow, 'id' | 'sing_video'>;
async function held(env: Env, s: Staff): Promise<Held[]> {
  const scope = scopeSql(s);
  return (await env.DB.prepare(`SELECT o.id, o.sing_video FROM orders o WHERE o.stage = 'ready' AND ${SING_HELD} AND ${scope.sql} ORDER BY json_extract(o.sing_video, '$.shoot.review.at') LIMIT 50`).bind(...scope.args).all<Held>()).results;
}
export async function heldTasks(env: Env, s: Staff): Promise<HomeTask[]> {
  return (await held(env, s)).map(r => {
    const at = readState(r).shoot!.review!.at;
    return {tone: 'warn', tag: 'Kiểm duyệt', title: r.id, sub: `Video bạn hát máy nghi lệch miệng, tự giao sau ${Math.max(1, Math.round((at + REVIEW_MAX_MS - Date.now()) / 3600_000))} giờ nếu không ai duyệt`, at, go: 'review'};
  });
}
export async function reviewQueue(c: Ctx) {
  await need(c, 'M02', 'Xem hàng chờ kiểm duyệt');
  const mock = mockLogin(c.env);
  return c.json((await held(c.env, c.get('staff'))).map(r => {
    const v = readState(r).shoot!;
    const w = v.review!;
    return {id: r.id, at: w.at, autoAt: w.at + REVIEW_MAX_MS, dur: v.end - v.start, clips: w.cams.map(i => ({n: i + 1, why: verdict(v.cams[i].clip?.sync).label})), reshootUsd: reshootUsd(v), videoUrl: mock ? null : `/api/admin/review/${r.id}/video`} satisfies ReviewRow;
  }));
}
async function heldRow(c: Ctx, action: string): Promise<OrderRow> {
  const id = c.req.param('id') ?? '';
  await need(c, 'M02', action, id);
  const s = scopeSql(c.get('staff'));
  const hit = await c.env.DB.prepare(`SELECT o.id FROM orders o WHERE o.id = ? AND ${s.sql}`).bind(id, ...s.args).first();
  return (hit && (await getRow(c.env, id))) || refuse(c, 'M02', action, id, 'Không có hoặc ngoài phạm vi', HIDDEN, 404);
}
export async function reviewFile(c: Ctx) {
  const row = await heldRow(c, 'Xem video chờ duyệt');
  // Ai cung vao duoc ban thu: khong mo hinh khach that
  if (mockLogin(c.env)) throw new AdminError('Bản thử không mở video của khách.', 409);
  const range = c.req.header('Range');
  // Trinh phat xin nhieu khoang: chi ghi nhat ky luc bat dau mo
  if (!range || /^bytes=0-/.test(range)) await audit(c, {perm: 'M02', action: 'Xem video chờ duyệt', target: row.id});
  return (await reviewVideo(c.env, row, range)) ?? c.json({error: 'Video này không còn chờ duyệt.'}, 404);
}
export async function reviewDecide(c: Ctx) {
  const how = (await body(c)).how;
  if (how !== 'ok' && how !== 'reshoot') throw new AdminError('Chọn giao hoặc quay lại.');
  const action = how === 'ok' ? 'Giao video cho khách' : 'Quay lại đoạn máy nghi lỗi';
  const row = await heldRow(c, action);
  if (how === 'reshoot' && mockLogin(c.env)) throw new AdminError('Quay lại tốn tiền thật nên bản thử không cho bấm.', 409);
  try {
    await decideReview(c.env, row.id, how);
  } catch (e) {
    if (e instanceof SingError) throw new AdminError(e.status === 503 ? 'Ví RunningHub không đủ để quay lại lúc này.' : e.message, 409);
    throw e;
  }
  await audit(c, {perm: 'M02', action, target: row.id});
  c.executionCtx.waitUntil(advanceSing(c.env, row.id).catch(() => {}));
  return c.json({ok: true});
}

// ── Phien ban va tep ──
const FILE_ORDERS = 12;
type Meta = {size?: number; at?: number};
export async function fileList(c: Ctx) {
  await need(c, 'M01', 'Xem phiên bản và tệp');
  const s = scopeSql(c.get('staff'));
  const q = (c.req.query('q') ?? '').trim().slice(0, 80);
  const page = Math.max(0, Math.min(5000, Number(c.req.query('page')) || 0));
  const {results} = await c.env.DB.prepare(`SELECT o.* FROM orders o WHERE ${s.sql} AND o.stage = 'ready' AND o.takes IS NOT NULL ${q ? 'AND o.id = ?' : ''} ORDER BY COALESCE(o.ready_at, o.created_at) DESC LIMIT ${FILE_ORDERS + 1} OFFSET ?`)
    .bind(...s.args, ...(q ? [q] : []), page * FILE_ORDERS).all<OrderRow & {ready_at: number | null}>();
  const rows = await Promise.all(results.slice(0, FILE_ORDERS).map(async o => {
    const meta = new Map((await c.env.BLOBS.list<Meta>({prefix: `audio/${o.id}/`})).keys.map(k => [k.name.slice(`audio/${o.id}/`.length), k.metadata]));
    const sent = o.unlocked_at ? sentTake(o) : null;
    const takes = parse<Take[]>(o.takes, []);
    const regens = parse<{mode: string; status: string; submittedAt?: number}[]>(o.regens, []);
    const out: FileRow[] = takes.map((t, i) => ({
      orderId: o.id, name: `Bản ${i + 1}${t.round ? `, tạo lại lần ${t.round}` : ''}`, kind: 'Nhạc', at: meta.get(String(i))?.at ?? (t.round ? (regens[t.round - 1]?.submittedAt ?? null) : o.ready_at), size: meta.get(String(i))?.size ?? null, inUse: sent === String(i),
      note: t.round ? (regens[t.round - 1]?.mode === 'lyrics' ? 'Khách đổi lời' : 'Khách đổi nhạc') : t.singerUrl ? 'Đã đổi sang giọng khách' : null,
    }));
    const ac = parse<{status?: string; submittedAt?: number}>(o.acoustic, {});
    if (ac.status === 'ready') out.push({orderId: o.id, name: 'Acoustic', kind: 'Nhạc', at: meta.get('acoustic')?.at ?? ac.submittedAt ?? null, size: meta.get('acoustic')?.size ?? null, inUse: sent === 'acoustic', note: null});
    const sing = readState(o);
    if (sing.file) out.push({orderId: o.id, name: 'Video bạn hát', kind: 'Video', at: sing.shoot?.doneAt ?? sing.shoot?.startedAt ?? null, size: sing.file.size, inUse: true, note: sing.reshoots ? `Khách quay lại ${sing.reshoots} lần` : null});
    for (const v of Object.values(parse<Partial<SlideState>>(o.slideshow, {}).videos ?? {})) if (v?.file) out.push({orderId: o.id, name: `Video ảnh ${v.ratio}`, kind: 'Video', at: v.startedAt, size: v.file.size, inUse: true, note: v.file.version > 1 ? `Bản dựng thứ ${v.file.version}` : null});
    return out;
  }));
  return c.json({rows: rows.flat(), page, more: results.length > FILE_ORDERS} satisfies FileList);
}
