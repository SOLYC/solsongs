// The share links (/s/<code>, /a/<code>) render in React, but Zalo, Messenger and Facebook do not run JS when they
// build a link preview: they only read og: tags from the HTML. Here we put the song/album cover, title and dedication
// into the <head> of index.html so the preview shows a cover.
import {albumView} from './album';
import {getByShareCode, sentTake, type Env, type OrderRow} from './pipeline';
import type {LyricSection, Take} from '../shared/catalog';

type Meta = {title: string; description: string; image: string | null; type: string};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

/** Cover of the take the customer sent (same as the share page plays). */
function takeCover(row: OrderRow): string | null {
  const take = sentTake(row);
  if (take === 'acoustic') return (JSON.parse(row.acoustic ?? '{}').take as Take | undefined)?.coverUrl ?? null;
  const takes: Take[] = row.takes ? JSON.parse(row.takes) : [];
  return takes[Number(take)]?.coverUrl ?? takes.find(t => t.coverUrl)?.coverUrl ?? null;
}

function chorus(row: OrderRow): string {
  const sections: LyricSection[] = row.lyrics ? JSON.parse(row.lyrics).sections : [];
  const s = sections.find(x => x.kind === 'chorus') ?? sections[0];
  return s ? s.lines.slice(0, 2).join(' / ') : '';
}

async function songMeta(env: Env, code: string): Promise<Meta | null> {
  const row = await getByShareCode(env, code);
  if (!row) return null;
  const brief = JSON.parse(row.brief) as {name: string; sender?: string; dedication?: string};
  const sender = brief.sender?.trim() ?? '';
  const who = sender ? `${sender[0].toLocaleUpperCase('vi')}${sender.slice(1)} tặng ${brief.name}` : `Tặng ${brief.name}`;
  const words = brief.dedication?.trim() || chorus(row);
  return {
    title: row.title ?? `Bài hát cho ${brief.name}`,
    description: clip(words ? `${who} · ${words}` : `${who} · Một bài hát riêng từ Sol Songs`, 180),
    image: takeCover(row),
    type: 'music.song',
  };
}

async function albumMeta(env: Env, code: string): Promise<Meta | null> {
  const v = await albumView(env, code);
  if (!v) return null;
  let image = v.coverUrl;
  if (!image) {
    // Album without its own cover: use the cover of the first song that has one
    for (const t of v.tracks) {
      const row = t.shareCode ? await getByShareCode(env, t.shareCode) : null;
      image = row ? takeCover(row) : null;
      if (image) break;
    }
  }
  const parts = [v.forName ? `Tặng ${v.forName}` : '', v.sub, `${v.tracks.length} bài hát`].filter(Boolean);
  const title = v.title.trim() || (v.forName.trim() ? `Album tặng ${v.forName.trim()}` : 'Album Sol Songs');
  return {title, description: clip(parts.join(' · '), 180), image, type: 'music.album'};
}

/** index.html with og: tags for the share link; falls back to the plain page when the code is unknown. */
export async function sharePage(env: Env, req: Request, kind: 's' | 'a', code: string): Promise<Response> {
  const url = new URL(req.url);
  const page = await env.ASSETS.fetch(new Request(new URL('/', url), {headers: req.headers}));
  const meta = await (kind === 's' ? songMeta(env, code) : albumMeta(env, code)).catch(() => null);
  if (!meta || !page.ok) return page;
  const abs = (p: string) => new URL(p, url.origin).href;
  const tags: [string, string][] = [
    ['og:site_name', 'Sol Songs'],
    ['og:type', meta.type],
    ['og:title', meta.title],
    ['og:description', meta.description],
    ['og:url', `${url.origin}${url.pathname}`],
    ['twitter:card', meta.image ? 'summary_large_image' : 'summary'],
    ['twitter:title', meta.title],
    ['twitter:description', meta.description],
  ];
  if (meta.image) tags.push(['og:image', abs(meta.image)], ['og:image:alt', meta.title], ['twitter:image', abs(meta.image)]);
  const html =
    `<meta name="description" content="${esc(meta.description)}" />` +
    tags.map(([k, v]) => `<meta ${k.startsWith('og:') ? 'property' : 'name'}="${k}" content="${esc(v)}" />`).join('');
  const res = new HTMLRewriter()
    .on('title', {element: el => void el.setInnerContent(`${meta.title} · Sol Songs`)})
    .on('head', {element: el => void el.append(html, {html: true})})
    .transform(page);
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', 'public, max-age=300');
  headers.delete('ETag');
  return new Response(res.body, {status: res.status, headers});
}
