// Album (v1.8): ten album, danh tang, dong phu, anh bia, kieu polaroid sang/dem, cac bai da mo khoa.
// Ai co link /a/<code> deu xem duoc; sua album can edit_token tra ve luc tao.
import type {AlbumInput, AlbumTheme, AlbumView} from '../shared/album';
import type {LyricSection} from '../shared/catalog';
import {getRow, lyricsOf, newCode, sentTake, sharedCover, type Env, type OrderRow} from './pipeline';

const MAX_TRACKS = 20;

type AlbumRow = {
  code: string;
  created_at: number;
  updated_at: number;
  edit_token: string;
  title: string;
  for_name: string;
  sub: string;
  theme: AlbumTheme;
  has_cover: number;
  order_ids: string;
};

const clean = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);

export function parseAlbumInput(raw: unknown): AlbumInput {
  const r = (raw ?? {}) as Record<string, unknown>;
  const ids = Array.isArray(r.orderIds) ? r.orderIds.map(x => clean(x, 20)).filter(Boolean) : [];
  return {
    title: clean(r.title, 60),
    forName: clean(r.forName, 40),
    sub: clean(r.sub, 40),
    theme: r.theme === 'dark' ? 'dark' : 'light',
    orderIds: [...new Set(ids)].slice(0, MAX_TRACKS),
  };
}

const coverKey = (code: string) => `albumcover/${code}/0`;

export async function createAlbum(env: Env, input: AlbumInput, cover: {bytes: ArrayBuffer; type: string} | null) {
  const code = newCode(7);
  const token = newCode(24);
  const now = Date.now();
  if (cover) await env.BLOBS.put(coverKey(code), cover.bytes, {metadata: {contentType: cover.type}});
  await env.DB.prepare(
    `INSERT INTO albums (code, created_at, updated_at, edit_token, title, for_name, sub, theme, has_cover, order_ids)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(code, now, now, token, input.title, input.forName, input.sub, input.theme, cover ? 1 : 0, JSON.stringify(input.orderIds))
    .run();
  return {code, token};
}

export async function updateAlbum(env: Env, code: string, token: string, input: AlbumInput, cover: {bytes: ArrayBuffer; type: string} | null) {
  const row = await env.DB.prepare('SELECT * FROM albums WHERE code = ?').bind(code).first<AlbumRow>();
  if (!row) throw new Error('Không tìm thấy album.');
  if (row.edit_token !== token) throw new Error('Không có quyền sửa album này.');
  if (cover) await env.BLOBS.put(coverKey(code), cover.bytes, {metadata: {contentType: cover.type}});
  await env.DB.prepare(
    `UPDATE albums SET title = ?, for_name = ?, sub = ?, theme = ?, has_cover = MAX(has_cover, ?), order_ids = ?, updated_at = ? WHERE code = ?`,
  )
    .bind(input.title, input.forName, input.sub, input.theme, cover ? 1 : 0, JSON.stringify(input.orderIds), Date.now(), code)
    .run();
}

/** Album cong khai: chi gom bai da mo khoa, phat ban khach da chon. */
export async function albumView(env: Env, code: string): Promise<AlbumView | null> {
  const row = await env.DB.prepare('SELECT * FROM albums WHERE code = ?').bind(code).first<AlbumRow>();
  if (!row) return null;
  const ids: string[] = JSON.parse(row.order_ids);
  const rows = (await Promise.all(ids.map(id => getRow(env, id)))).filter((o): o is OrderRow => !!o && !!o.unlocked_at && (o.stage as string) !== 'deleted' && !o.removed_at);
  // Bo bai cua tai khoan dang cho xoa (link chia se tam ngung)
  const owners = [...new Set(rows.map(o => o.owner_email).filter((e): e is string => !!e))];
  const paused = owners.length
    ? new Set(
        (await env.DB.prepare(`SELECT email FROM users WHERE delete_at IS NOT NULL AND email IN (${owners.map(() => '?').join(',')})`).bind(...owners).all<{email: string}>()).results.map(r => r.email),
      )
    : new Set<string>();
  const orders = rows.filter(o => !o.owner_email || !paused.has(o.owner_email));
  return {
    code: row.code,
    title: row.title,
    forName: row.for_name,
    sub: row.sub,
    theme: row.theme,
    coverUrl: row.has_cover ? `/api/media/${coverKey(code)}?v=${row.updated_at}` : null,
    tracks: orders.map(o => {
      const brief = JSON.parse(o.brief) as {name: string};
      const take = sentTake(o);
      return {
        orderId: o.id,
        title: o.title ?? `Bài hát cho ${brief.name}`,
        recipient: brief.name,
        audioUrl: `/api/media/audio/${o.id}/${take}?share=${encodeURIComponent(o.share_code ?? '')}`,
        coverUrl: sharedCover(o),
        previewUrl: `/api/media/preview/${o.id}/${take}`,
        take,
        shareCode: o.share_code,
        lyrics: lyricsOf(o, take),
        dlPaid: !!o.dl_paid,
      };
    }),
  };
}
