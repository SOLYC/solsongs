// Kiem tra tu ngoai nhu khach: khong dang nhap, khong ghi gi, khong ton tien.
import type {HealthCheck} from '../shared/health';

class Bad extends Error {}

async function get(url: string, headers: Record<string, string> = {}) {
  try {
    return await fetch(url, {headers: {'User-Agent': 'solsongs-watchdog', ...headers}, signal: AbortSignal.timeout(20_000), redirect: 'manual'});
  } catch (e) {
    throw new Bad(e instanceof Error && e.name === 'TimeoutError' ? 'không trả lời sau 20 giây' : 'không kết nối được');
  }
}

async function json(url: string, want = 200): Promise<any> {
  const r = await get(url);
  if (r.status !== want) {
    await r.body?.cancel();
    throw new Bad(`trả về ${r.status}`);
  }
  return r.json().catch(() => {
    throw new Bad('trả về dữ liệu hỏng');
  });
}

/** Dau ghi chu khi web tam dung thanh toan: khong phai loi, nhung cung khong ke la "van chay". */
export const PAUSED = 'đang tạm dừng';

async function one(key: string, label: string, run: () => Promise<string | void>): Promise<HealthCheck> {
  try {
    return {key, label, ok: true, note: (await run()) || undefined};
  } catch (e) {
    return {key, label, ok: false, note: e instanceof Bad ? e.message : 'lỗi khác'};
  }
}

export const webChecks = (origin: string, shareCode: () => Promise<string | null>): Promise<HealthCheck[]> =>
  Promise.all([
    one('home', 'Trang chủ', async () => {
      const r = await get(`${origin}/`);
      const html = await r.text();
      if (r.status !== 200) throw new Bad(`trả về ${r.status}`);
      const js = /<script[^>]+src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
      if (!js) throw new Bad('trang trắng, thiếu mã giao diện');
      const s = await get(`${origin}${js}`);
      await s.body?.cancel();
      // Thieu file thi may chu tra trang chu (200, text/html) chu khong tra 404
      if (s.status !== 200 || !s.headers.get('Content-Type')?.includes('javascript')) throw new Bad('trang trắng, không tải được mã giao diện');
    }),
    one('login', 'Đăng nhập', async () => {
      const me = await json(`${origin}/api/me`);
      if (!('user' in me)) throw new Bad('trả về dữ liệu hỏng');
    }),
    one('listen', 'Trang nghe và phát nhạc', async () => {
      const code = await shareCode();
      if (!code) return 'chưa có bài nào để thử';
      const song = await json(`${origin}/api/s/${encodeURIComponent(code)}`);
      if (!song.audioUrl) throw new Bad('trang nghe thiếu bài hát');
      const r = await get(new URL(song.audioUrl, origin).href, {Range: 'bytes=0-1023'});
      const size = (await r.arrayBuffer()).byteLength;
      if (r.status !== 206 && r.status !== 200) throw new Bad(`không phát được nhạc (${r.status})`);
      if (!r.headers.get('Content-Type')?.startsWith('audio/') || size < 1024) throw new Bad('file nhạc hỏng');
    }),
    one('pay', 'Thanh toán', async () => {
      const p = await json(`${origin}/api/payments/readiness`);
      if (p.status === 'PAUSED') return `${PAUSED}, khách chỉ nghe thử`;
      if (p.status !== 'READY' && p.status !== 'SIMULATED') throw new Bad('cổng thanh toán đang tắt');
    }),
    one('admin', 'Trang quản trị', async () => {
      const r = await get(`${origin}/admin`);
      await r.body?.cancel();
      // 302: Cloudflare Access dung truoc trang quan tri
      if (r.status !== 200 && r.status !== 302) throw new Bad(`trả về ${r.status}`);
      const a = await get(`${origin}/api/admin/me`);
      await a.body?.cancel();
      if (a.status !== 401 && a.status !== 302 && a.status !== 403) throw new Bad(`trả về ${a.status}`);
    }),
  ]);
