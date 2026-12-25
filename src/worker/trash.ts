// Thung rac: xoa bai hat, video cua khach tu admin. Xoa la an ngay (stage = 'deleted'), 7 ngay sau cron moi xoa han tep va noi dung.
import {anyRow, type Env, type OrderRow} from './pipeline';
import {deletePrefix, eraseOrders} from './privacy';
import {readState as readSing} from './singVideo';
import type {SlideState} from './slideshow';

export const TRASH_DAYS = 7;
export type TrashWhat = 'all' | 'video';
export type TrashRow = {id: string; order_id: string; what: TrashWhat; data: string | null; reason: string; by_name: string; at: number; purge_at: number | null};
/** sing: trang thai cu; after: trang thai de lai, con y nguyen thi moi khoi phuc duoc. */
type Data = {stage?: string; sing?: string | null; after?: string | null; slideshow?: string | null};
export const OPEN = 'restored_at IS NULL AND purged_at IS NULL';

const json = <T,>(s: string | null | undefined, d: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : d;
  } catch {
    return d;
  }
};
export const slidesOf = (row: Pick<OrderRow, 'slideshow'>) => json<Partial<SlideState>>(row.slideshow, {}).videos ?? {};
/** Video da co file: 'sing', '9:16', '16:9'. */
export const videosOf = (row: Pick<OrderRow, 'sing_video' | 'slideshow'>): string[] => [
  ...(readSing(row).file ? ['sing'] : []), ...Object.entries(slidesOf(row)).filter(([, v]) => v?.file).map(([k]) => k),
];

const videoBusy = (row: OrderRow) => {
  const shoot = readSing(row).shoot?.stage;
  return (!!shoot && shoot !== 'ready' && shoot !== 'failed') || Object.values(slidesOf(row)).some(v => ['timing', 'uploading', 'rendering', 'saving'].includes(v?.status ?? ''));
};
/** Ly do chua xoa duoc; null: xoa duoc. */
async function blocked(env: Env, row: OrderRow, what: TrashWhat): Promise<string | null> {
  if (videoBusy(row)) return 'đang làm video, chờ xong rồi xoá';
  if (what === 'video') return row.stage === 'ready' && videosOf(row).length ? null : 'không có video';
  if (row.stage !== 'ready' && row.stage !== 'failed') return 'đang tạo bài, chờ xong rồi xoá';
  if (json<{status?: string}>(row.acoustic, {}).status === 'running' || json<{status: string}[]>(row.regens, []).some(r => r.status === 'lyrics' || r.status === 'running')) return 'đang tạo thêm bản nhạc, chờ xong rồi xoá';
  const pay = await env.DB.prepare("SELECT 1 FROM payment_attempts WHERE order_id = ? AND status IN ('CREATED','PENDING') AND expires_at > ?").bind(row.id, Date.now()).first();
  return pay ? 'khách đang thanh toán, thử lại sau ít phút' : null;
}

/** Tra loi null: da xoa; chuoi: ly do khong xoa. keep: khong hen ngay xoa han. */
export async function trashOrder(env: Env, id: string, what: TrashWhat, by: {id: string; name: string}, reason: string, keep: boolean): Promise<string | null> {
  const row = await anyRow(env, id);
  if (!row || (row.stage as string) === 'deleted') return 'không còn trong hệ thống';
  const no = await blocked(env, row, what);
  if (no) return no;
  const now = Date.now();
  const data: Data = {};
  let change: D1PreparedStatement;
  // Ghi co dieu kien: don vua doi trang thai thi khong xoa
  if (what === 'all') {
    data.stage = row.stage;
    change = env.DB.prepare("UPDATE orders SET stage = 'deleted', updated_at = ? WHERE id = ? AND stage = ? AND updated_at = ?").bind(now, id, row.stage, row.updated_at);
  } else {
    // Nhu khach tu xoa: giu so luot da quay va chi phi, bo anh va file
    const s = readSing(row);
    data.sing = row.sing_video ?? null;
    data.after = row.sing_video ? JSON.stringify({...s, gen: s.gen + 1, active: false, photo: undefined, look: undefined, consentAt: undefined, sheet: undefined, shoot: undefined, file: undefined, onShare: false, deleted: true}) : null;
    data.slideshow = row.slideshow ?? null;
    change = env.DB.prepare("UPDATE orders SET sing_video = ?, slideshow = NULL, updated_at = ? WHERE id = ? AND stage = 'ready' AND updated_at = ?").bind(data.after, now, id, row.updated_at);
  }
  // Mot giao dich: chi ghi vao thung rac khi lenh tren doi dung mot dong
  const [r] = await env.DB.batch([
    change,
    env.DB.prepare('INSERT INTO trash (id, order_id, what, data, reason, by_id, by_name, at, purge_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1')
      .bind(crypto.randomUUID(), id, what, JSON.stringify(data), reason, by.id, by.name, now, keep ? null : now + TRASH_DAYS * 86400_000),
  ]);
  return r.meta.changes === 1 ? null : 'vừa đổi trạng thái, thử lại';
}

/** null: da khoi phuc; chuoi: ly do khong duoc. */
export async function restoreTrash(env: Env, t: TrashRow): Promise<string | null> {
  const d = json<Data>(t.data, {});
  const now = Date.now();
  const change = t.what === 'all'
    ? env.DB.prepare(`UPDATE orders SET stage = ?, updated_at = ? WHERE id = ? AND stage = 'deleted' AND EXISTS (SELECT 1 FROM trash WHERE id = ? AND ${OPEN})`).bind(d.stage ?? 'ready', now, t.order_id, t.id)
    : env.DB.prepare(`UPDATE orders SET sing_video = ?, slideshow = ?, updated_at = ? WHERE id = ? AND stage != 'deleted' AND sing_video IS ? AND slideshow IS NULL AND EXISTS (SELECT 1 FROM trash WHERE id = ? AND ${OPEN})`)
      .bind(d.sing ?? null, d.slideshow ?? null, now, t.order_id, d.after ?? null, t.id);
  const [r] = await env.DB.batch([change, env.DB.prepare('UPDATE trash SET restored_at = ?, data = NULL WHERE id = ? AND changes() = 1').bind(now, t.id)]);
  if (r.meta.changes === 1) return null;
  return t.what === 'video' ? 'Bài đang nằm trong mục đã xoá, hoặc khách đã làm video mới.' : 'Đơn này không khôi phục được nữa.';
}

/** Xoa han video cu, chua lai tep cua video khach lam sau do. */
async function purgeVideo(env: Env, id: string) {
  const row = await anyRow(env, id);
  const used = `${row?.sing_video ?? ''}${row?.slideshow ?? ''}`;
  for (const p of ['slide', 'slidemp4', 'singphoto', 'singsheet', 'singclip', 'singmp4']) {
    await deletePrefix(env, `${p}/${id}/`, k => used.includes(k.slice(p.length + id.length + 2).split('/')[0].replace(/^prompt-/, '')));
  }
}

/** Cron: xoa han nhung thu da qua han giu. Moi lan vai don de khong vuot gioi han lenh cua Worker. */
export async function sweepTrash(env: Env) {
  const {results} = await env.DB.prepare(`SELECT id, order_id, what FROM trash WHERE ${OPEN} AND purge_at <= ? ORDER BY purge_at LIMIT 3`).bind(Date.now()).all<Pick<TrashRow, 'id' | 'order_id' | 'what'>>();
  for (const t of results) {
    // Giu cho truoc: tu day khong khoi phuc duoc nua, tranh khoi phuc giua luc dang xoa tep
    const lock = await env.DB.prepare(`UPDATE trash SET purged_at = ? WHERE id = ? AND ${OPEN}`).bind(Date.now(), t.id).run();
    if (lock.meta.changes !== 1) continue;
    try {
      if (t.what === 'video') await purgeVideo(env, t.order_id);
      else {
        const o = await env.DB.prepare("SELECT id, answers FROM orders WHERE id = ? AND stage = 'deleted'").bind(t.order_id).first<{id: string; answers: string}>();
        // Giu dong trong de so lieu, chi phi va so ke toan khong doi
        if (o) await eraseOrders(env, [o], true);
      }
      await env.DB.prepare('UPDATE trash SET data = NULL WHERE id = ?').bind(t.id).run();
    } catch (e) {
      console.error('trash_purge_failed', t.id, e instanceof Error ? e.message : String(e));
      await env.DB.prepare('UPDATE trash SET purged_at = NULL, purge_at = ? WHERE id = ?').bind(Date.now() + 3600_000, t.id).run();
    }
  }
}
