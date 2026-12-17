// Tai MP3 co metadata (mockups/tai-ve-metadata.html): gan tag ID3 vao file MP3 goc trong KV luc khach tai, khong nen lai.
import type {LyricSection, Take} from '../shared/catalog';
import {tagMp3, type SongTags} from '../shared/id3';
import {lyricsOf, type Brief, type Env, type OrderRow} from './pipeline';

export const ARTIST = 'Sol Songs';

/** Loi bai dang chu, giong file TXT tai ve. */
export const lyricsText = (sections: LyricSection[]) => sections.map(s => `[${s.name}]\n${s.lines.join('\n')}`).join('\n\n');

/** Ban nhac cua don: so ban ('0', '1', ban tao lai) hoac 'acoustic'. */
function takeOf(row: OrderRow, take: string): Take | null {
  if (take === 'acoustic') return row.acoustic ? ((JSON.parse(row.acoustic) as {take?: Take}).take ?? null) : null;
  if (!/^\d+$/.test(take)) return null;
  const takes: Take[] = row.takes ? JSON.parse(row.takes) : [];
  return takes[Number(take)] ?? null;
}

/** Ten hien thi cua ban: "Bản 1", "Bản acoustic". */
export const takeLabel = (take: string) => (take === 'acoustic' ? 'Bản acoustic' : `Bản ${Number(take) + 1}`);

/** Doc anh bia cua ban tu KV (link dang /api/media/cover/<id>/<n>). */
async function coverOf(env: Env, t: Take): Promise<SongTags['cover']> {
  const key = t.coverUrl?.match(/^\/api\/media\/(cover\/[^?]+)/)?.[1];
  if (!key) return undefined;
  const {value, metadata} = await env.BLOBS.getWithMetadata<{contentType?: string}>(key, 'arrayBuffer');
  if (!value) return undefined;
  return {mime: metadata?.contentType ?? 'image/jpeg', data: new Uint8Array(value)};
}

/** Thong tin gan vao file cua 1 ban. */
export async function songTags(env: Env, row: OrderRow, take: string, t: Take): Promise<SongTags> {
  const brief: Brief = JSON.parse(row.brief);
  const title = row.title ?? (brief.name ? `Bài hát cho ${brief.name}` : 'Bài hát của bạn');
  const year = String(new Date(row.created_at).getUTCFullYear());
  const forWhom = [brief.name && `Dành tặng ${brief.name}`, brief.sender && `từ ${brief.sender}`].filter(Boolean).join(' · ');
  return {
    title,
    artist: ARTIST,
    album: title,
    genre: brief.genreLabel || undefined,
    year,
    track: /^\d+$/.test(take) ? String(Number(take) + 1) : undefined,
    comment: [forWhom, 'solsong.ai'].filter(Boolean).join(' · '),
    copyright: `© ${year} ${ARTIST}`,
    lyrics: lyricsText(lyricsOf(row, take)) || undefined,
    cover: await coverOf(env, t),
  };
}

/** Ten file an toan cho moi he dieu hanh. */
export const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();

/** File MP3 da gan tag cua 1 ban, null neu khong co hoac khong phai MP3. */
export async function taggedMp3(env: Env, row: OrderRow, take: string): Promise<{data: Uint8Array<ArrayBuffer>; name: string} | null> {
  const t = takeOf(row, take);
  if (!t) return null;
  const {value, metadata} = await env.BLOBS.getWithMetadata<{contentType?: string}>(`audio/${row.id}/${take}`, 'arrayBuffer');
  if (!value) return null;
  const type = metadata?.contentType ?? 'audio/mpeg';
  if (!/mpeg|mp3/.test(type)) return null;
  const tags = await songTags(env, row, take, t);
  return {data: tagMp3(new Uint8Array(value), tags), name: `${safeName(tags.title)} - ${takeLabel(take)}.mp3`};
}
