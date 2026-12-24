// Doc bang so sanh v1 voi ban chinh (trang bao cao noi bo trong KV) de bot tra loi trong nhom.
import type {Compare} from '../shared/health';

const PREFIX = 'report/v1-khac-ban-chinh-';
const ENTITY: Record<string, string> = {amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' '};
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&(amp|lt|gt|quot|nbsp);/g, (_, e: string) => ENTITY[e]).replace(/\s+/g, ' ').trim();

/** Moi hang: o so, <th scope="row"> ten, ban chinh, v1, luu y. Hang nhom: <tr class="g">. */
export function parseCompare(html: string): Omit<Compare, 'url'> {
  const groups: Compare['groups'] = [];
  for (const [, cls, row] of html.matchAll(/<tr([^>]*)>([\s\S]*?)<\/tr>/g)) {
    if (/class="g"/.test(cls)) {
      groups.push({name: text(row), rows: []});
      continue;
    }
    const m = /<th scope="row">([\s\S]*?)<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/.exec(row);
    if (!m) continue;
    if (!groups.length) groups.push({name: '', rows: []});
    groups.at(-1)!.rows.push({name: text(m[1]), main: text(m[2]), v1: text(m[3])});
  }
  return {sha: /<meta name="sha" content="(\w{7})"/.exec(html)?.[1] ?? '', updated: /Cập nhật (\d+\/\d+\/\d+)/.exec(html)?.[1] ?? '', groups: groups.filter(g => g.rows.length)};
}

export async function loadCompare(blobs: KVNamespace, base: string): Promise<Compare | null> {
  const key = (await blobs.list({prefix: PREFIX})).keys.map(k => k.name).find(k => k.endsWith('/index.html'));
  const html = key && (await blobs.get(key));
  if (!html) return null;
  const c = parseCompare(html);
  return c.groups.length ? {...c, url: `${base}/bao-cao/${key.split('/')[1]}/`} : null;
}
