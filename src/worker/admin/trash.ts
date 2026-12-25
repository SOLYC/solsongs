// Quan tri cao nhat: nhan ra bai (ten, anh bia), nghe, xem va xoa. Moi lan mo nghe, xem, xoa, khoi phuc deu ghi nhat ky; nhat ky khong co ten bai.
import type {SongInfo, TrashResult, TrashView} from '../../shared/admin';
import {type Answers, OCCASIONS, type Take} from '../../shared/catalog';
import type {SlideRatio} from '../../shared/slideshow';
import {anyRow, type Env, type OrderRow} from '../pipeline';
import {singMedia, singMediaKey} from '../singVideo';
import {videoResponse} from '../slideshow';
import {OPEN, restoreTrash, trashOrder, type TrashRow, videosOf} from '../trash';
import {mockLogin} from './access';
import {AdminError, audit, body, type Ctx, HIDDEN, need, oneLine, refuse} from './guard';
import {parse, reasonOf} from './orders';

const HIDDEN_TEST = 'Đã che trên bản thử';
const coverKey = (takes: Take[]) => takes.map(t => /^\/api\/media\/(cover\/[^?]+)/.exec(t.coverUrl ?? '')?.[1]).find(Boolean) ?? null;

export async function songInfo(env: Env, ids: string[]): Promise<Map<string, SongInfo>> {
  if (!ids.length) return new Map();
  const mock = mockLogin(env);
  const {results} = await env.DB.prepare(`SELECT id, title, takes, acoustic, sing_video, slideshow, answers FROM orders WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids)
    .all<Pick<OrderRow, 'id' | 'title' | 'takes' | 'acoustic' | 'sing_video' | 'slideshow' | 'answers'>>();
  return new Map(results.map(r => {
    const takes = parse<Take[]>(r.takes, []);
    const occ = parse<Partial<Answers>>(r.answers, {}).occ;
    return [r.id, {
      title: r.title && mock ? HIDDEN_TEST : r.title, cover: !mock && !!coverKey(takes), occasion: (occ && OCCASIONS[occ]) || null, takes: takes.length, sec: takes[0]?.durationSec ?? null,
      acoustic: parse<{status?: string}>(r.acoustic, {}).status === 'ready', videos: videosOf(r), playable: !mock,
    }];
  }));
}

async function open(c: Ctx, action: string): Promise<OrderRow> {
  const id = c.req.param('id') ?? '';
  await need(c, 'O11', action, id);
  // Ai cung vao duoc ban thu: khong mo bai, anh cua khach that
  if (mockLogin(c.env)) throw new AdminError('Bản thử không mở bài của khách.', 409);
  return (await anyRow(c.env, id)) ?? refuse(c, 'O11', action, id, 'Không có', HIDDEN, 404);
}
const gone = () => new AdminError('Không tìm thấy tệp này.', 404);

export async function songCover(c: Ctx) {
  const row = await open(c, 'Xem ảnh bìa');
  const key = coverKey(parse<Take[]>(row.takes, []));
  const {value, metadata} = key ? await c.env.BLOBS.getWithMetadata<{contentType?: string}>(key, 'arrayBuffer') : {value: null, metadata: null};
  if (!value) throw gone();
  const type = metadata?.contentType ?? '';
  return new Response(value, {headers: {'Content-Type': /^image\/(jpeg|png|webp)$/.test(type) ? type : 'image/jpeg', 'X-Content-Type-Options': 'nosniff'}});
}

/** Trinh phat xin nhieu khoang: chi ghi nhat ky luc bat dau mo. */
const starts = (range: string | undefined) => !range || /^bytes=0-/.test(range);

export async function songAudio(c: Ctx) {
  const row = await open(c, 'Nghe bài');
  const n = c.req.param('n') ?? '';
  if ((row.stage as string) === 'deleted' || !/^(\d{1,2}|acoustic)$/.test(n)) throw gone();
  const {value, metadata} = await c.env.BLOBS.getWithMetadata<{contentType?: string}>(`audio/${row.id}/${n}`, 'arrayBuffer');
  if (!value) throw gone();
  const range = c.req.header('Range');
  if (starts(range)) await audit(c, {perm: 'O11', action: 'Nghe bài', target: row.id});
  const size = value.byteLength;
  const type = metadata?.contentType ?? '';
  const headers = {'Content-Type': /^audio\/[\w.+-]+$/.test(type) ? type : 'audio/mpeg', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff'};
  const m = /^bytes=(\d*)-(\d*)$/.exec(range ?? '');
  if (!m || (!m[1] && !m[2])) return new Response(value, {headers: {...headers, 'Content-Length': String(size)}});
  const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (from >= size || from > to) return new Response(null, {status: 416, headers: {'Content-Range': `bytes */${size}`}});
  return new Response(value.slice(from, to + 1), {status: 206, headers: {...headers, 'Content-Range': `bytes ${from}-${to}/${size}`, 'Content-Length': String(to - from + 1)}});
}

export async function songVideo(c: Ctx) {
  const row = await open(c, 'Xem video');
  const kind = c.req.param('kind') ?? '';
  const name = kind.replace('x', ':');
  if ((row.stage as string) === 'deleted' || !videosOf(row).includes(name)) throw gone();
  const range = c.req.header('Range');
  if (starts(range)) await audit(c, {perm: 'O11', action: 'Xem video', target: row.id});
  const key = kind === 'sing' ? singMediaKey(row, 'video') : null;
  return (key ? await singMedia(c.env, row, 'video', key, range, false) : await videoResponse(c.env, row, name as SlideRatio, range, false)) ?? c.json({error: 'Không tìm thấy tệp này.'}, 404);
}

const MAX = 50;
export async function trashOrders(c: Ctx) {
  const b = await body(c);
  const ids = Array.isArray(b.ids) ? [...new Set(b.ids.filter((x): x is string => typeof x === 'string' && /^[\w-]{4,40}$/.test(x)))] : [];
  const what = b.what === 'video' ? 'video' : b.what === 'all' ? 'all' : null;
  await need(c, 'O11', 'Xoá nội dung', ids.length === 1 ? ids[0] : `${ids.length} đơn`);
  if (!ids.length || !what) throw new AdminError('Chọn ít nhất một đơn để xoá.');
  if (ids.length > MAX) throw new AdminError(`Mỗi lần xoá tối đa ${MAX} đơn.`);
  const reason = await reasonOf(c);
  const paid = (await c.env.DB.prepare(`SELECT COUNT(DISTINCT order_id) AS n FROM payment_attempts WHERE paid_at IS NOT NULL AND order_id IN (${ids.map(() => '?').join(',')})`).bind(...ids).first<{n: number}>())!.n;
  if (paid && b.paidOk !== true) throw new AdminError(`Có ${paid} đơn khách đã trả tiền. Cần xác nhận trước khi xoá.`, 409);
  const s = c.get('staff');
  const out: TrashResult = {done: 0, skipped: []};
  for (const id of ids) {
    const no = await trashOrder(c.env, id, what, s, reason, mockLogin(c.env));
    if (no) out.skipped.push({id, why: no});
    else {
      out.done++;
      await audit(c, {perm: 'O11', action: what === 'all' ? 'Xoá bài hát và video' : 'Xoá video', target: id, reason});
    }
  }
  return c.json(out);
}

export async function listTrash(c: Ctx) {
  await need(c, 'O11', 'Xem mục đã xoá');
  const {results} = await c.env.DB.prepare(`SELECT * FROM trash WHERE ${OPEN} ORDER BY at DESC LIMIT 200`).all<TrashRow>();
  const songs = await songInfo(c.env, [...new Set(results.map(r => r.order_id))].slice(0, 90));
  return c.json({rows: results.map(r => ({id: r.id, orderId: r.order_id, what: r.what, reason: r.reason, by: r.by_name, at: r.at, purgeAt: r.purge_at, song: songs.get(r.order_id) ?? null}))} satisfies TrashView);
}

export async function restore(c: Ctx) {
  const id = oneLine(c.req.param('id'), 60);
  await need(c, 'O11', 'Khôi phục nội dung');
  const t = await c.env.DB.prepare(`SELECT * FROM trash WHERE id = ? AND ${OPEN}`).bind(id).first<TrashRow>();
  if (!t) throw new AdminError('Mục này đã được khôi phục hoặc đã xoá hẳn.', 409);
  const no = await restoreTrash(c.env, t);
  if (no) throw new AdminError(no, 409);
  await audit(c, {perm: 'O11', action: t.what === 'all' ? 'Khôi phục bài hát và video' : 'Khôi phục video', target: t.order_id});
  return listTrash(c);
}
