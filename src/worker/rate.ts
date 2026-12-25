// Khach cham diem ho tro (1-5) tu link trong email dong yeu cau. Link la chia khoa: khong can dang nhap, trang khong hien gi cua vu viec.
// Mo link chi hien nut: phan mem quet thu hay mo link san nen khong duoc tinh diem o buoc GET.
import type {Env} from './pipeline';

const OPEN_MS = 30 * 86400_000;
export const RATES = ['Rất tệ', 'Chưa tốt', 'Tạm được', 'Hài lòng', 'Rất hài lòng'];

const page = (body: string, status = 200) => new Response(`<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Đánh giá hỗ trợ · Solsong</title><style>
body{margin:0;background:#f3ede3;font:16px/1.6 Arial,Helvetica,sans-serif;color:#1d2a44}main{max-width:440px;margin:12vh auto 0;padding:28px 24px;background:#fbf6ee;border-radius:20px;text-align:center}
h1{font-size:22px;line-height:1.35;margin:0 0 18px}form{display:grid;gap:10px}button{font:700 15px Arial;padding:13px;border-radius:999px;border:1px solid #d9cdb8;background:#fff;color:#1d2a44;cursor:pointer}button.on{background:#d4682a;border-color:#d4682a;color:#fff}p{margin:0;color:#55607a}@media(max-width:480px){main{margin:24px 14px}}</style></head><body><main>${body}</main></body></html>`,
  {status, headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"}});
const gone = () => page('<h1>Link này không còn dùng được</h1><p>Link đánh giá có hiệu lực 30 ngày.</p>', 404);

export async function ratePage(env: Env, token: string, req: Request): Promise<Response> {
  if (!/^[0-9a-f]{32}$/.test(token)) return gone();
  const since = Date.now() - OPEN_MS;
  if (req.method === 'POST') {
    const n = Number((await req.formData().catch(() => null))?.get('diem'));
    if (!Number.isInteger(n) || n < 1 || n > 5) return gone();
    const r = await env.DB.prepare('UPDATE claims SET rating = ?, rated_at = ? WHERE rate_token = ? AND closed_at > ?').bind(n, Date.now(), token, since).run();
    return r.meta.changes === 1 ? page('<h1>Cảm ơn bạn</h1><p>Solsong đã ghi nhận đánh giá của bạn.</p>') : gone();
  }
  if (!(await env.DB.prepare('SELECT 1 FROM claims WHERE rate_token = ? AND closed_at > ?').bind(token, since).first())) return gone();
  const pick = Number(new URL(req.url).searchParams.get('d'));
  return page(`<h1>Bạn hài lòng với cách Solsong hỗ trợ không?</h1><form method="post">${RATES.map((l, i) => `<button name="diem" value="${i + 1}"${pick === i + 1 ? ' class="on"' : ''}>${i + 1} · ${l}</button>`).reverse().join('')}</form>`);
}
