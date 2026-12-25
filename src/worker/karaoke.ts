// Karaoke: nhac nen (bo giong) cua 1 ban nhac, lay `instrumental.wav` trong zip tach giong (mureka stem-song).
// Ban da do moc loi trong 20 gio qua thi dung lai zip do (khong ton them); khong thi tach lai (~30s, $0.06).
// File WAV ~21 MB cho 2 phut, lon hon gioi han 1 value KV khi bai dai, nen luu thanh nhieu phan `beatpart/<id>/<take>/<i>`.
import type {Env} from './pipeline';
import {adoptStemZip, freshStemZip, submitStem, syncStemTask} from './lyricSync';
import {logFail, logSpend} from './spend';
import {costOf, isFailure, isSuccess, queryTask} from './runninghub';
import {zipEntries, zipStream} from './zipRange';

const TTL_SEC = 60 * 86400;
const STEM_TIMEOUT_MS = 10 * 60_000;
const PART_BYTES = 16 * 1024 * 1024;
const MAX_TRIES = 2;
/** Dang giai nen thi giu khoa, de cac lan hoi cung luc khong lam trung. */
const BUSY_MS = 120_000;

type BeatState = {
  status: 'stem' | 'extract' | 'ready' | 'failed';
  startedAt: number;
  task?: string;
  zipUrl?: string;
  tries: number;
  busyUntil?: number;
  parts?: number;
  bytes?: number;
  costUsd: number;
  /** Task tach giong muon cua buoc do moc loi (tien da tinh ben do). */
  shared?: boolean;
  error?: string;
};

export type BeatView = {status: 'none' | 'preparing' | 'ready' | 'failed'; error: string | null};

const key = (id: string, take: string) => `beat/${id}/${take}`;
const partKey = (id: string, take: string, i: number) => `beatpart/${id}/${take}/${i}`;
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

async function save(env: Env, id: string, take: string, s: BeatState) {
  await env.BLOBS.put(key(id, take), JSON.stringify(s), {expirationTtl: TTL_SEC, metadata: {status: s.status}});
}

const view = (s: BeatState | null): BeatView =>
  !s ? {status: 'none', error: null} : s.status === 'ready' ? {status: 'ready', error: null} : s.status === 'failed' ? {status: 'failed', error: 'Chưa tách được nhạc nền, bạn thử lại sau nhé.'} : {status: 'preparing', error: null};

export async function beatView(env: Env, id: string, take: string): Promise<BeatView> {
  return view(await env.BLOBS.get<BeatState>(key(id, take), 'json'));
}

/** Tien them 1 buoc. `retry` = khach bam thu lai sau khi loi. */
export async function advanceBeat(env: Env, id: string, take: string, retry = false): Promise<BeatView> {
  let s = await env.BLOBS.get<BeatState>(key(id, take), 'json');
  if (s?.status === 'ready' || (s?.status === 'failed' && !retry)) return view(s);
  const fail = async (st: BeatState, error: string) => {
    const out: BeatState = {...st, status: 'failed', error, busyUntil: undefined};
    await save(env, id, take, out);
    return view(out);
  };

  // 1. Bat dau: dung zip cua buoc do moc loi neu con, khong thi gui tach giong
  if (!s || s.status === 'failed') {
    const base: BeatState = {status: 'stem', startedAt: Date.now(), tries: 0, costUsd: 0};
    const zip = await freshStemZip(env, id, take);
    // Buoc do moc loi dang tach giong ban nay: theo doi chung task do, khoi tra tien 2 lan
    const prevTask = s?.task;
    const sharedTask = zip ? null : await syncStemTask(env, id, take);
    // Task chung vua hong (vd RunningHub qua tai) thi thu lai bang task rieng
    const shared = sharedTask && sharedTask !== prevTask ? sharedTask : null;
    if (zip) s = {...base, status: 'extract', zipUrl: zip};
    else if (shared) s = {...base, task: shared, shared: true};
    else {
      try {
        s = {...base, task: await submitStem(env, id, take)};
      } catch (e) {
        return fail(base, `Tách giọng lỗi: ${msg(e)}`);
      }
    }
    await save(env, id, take, s);
    if (s.status === 'stem') return view(s);
  }

  // 2. Cho tach giong xong
  if (s.status === 'stem') {
    const res = await queryTask(env.RUNNINGHUB_API_KEY, s.task!);
    if (isFailure(res.status)) {
      if (!s.shared) await logFail(env, 'runninghub', 'stem', new Error(res.errorMessage || res.status), Date.now() - s.startedAt);
      return fail(s, `Tách giọng lỗi: ${res.errorMessage || res.status}`);
    }
    if (!isSuccess(res.status)) return Date.now() - s.startedAt > STEM_TIMEOUT_MS ? fail(s, 'Tách giọng quá lâu') : view(s);
    const zipUrl = (res.results ?? []).map(r => r.url || r.outputUrl).find(Boolean);
    if (!zipUrl) return fail(s, 'Tách giọng không trả file');
    s = {...s, status: 'extract', zipUrl, costUsd: s.shared ? 0 : costOf(res)};
    if (!s.shared) await logSpend(env, 'runninghub', 'stem', costOf(res), undefined, Date.now() - s.startedAt);
    await save(env, id, take, s);
    // Task rieng cua karaoke: dua zip sang buoc do moc loi (no co the da hong vi RunningHub qua tai)
    if (!s.shared) await adoptStemZip(env, id, take, zipUrl);
  }

  // 3. Lay instrumental.wav theo luong, cat thanh tung phan luu KV
  if (s.busyUntil && s.busyUntil > Date.now()) return view(s);
  if (s.tries >= MAX_TRIES) return fail(s, s.error ?? 'Lấy nhạc nền lỗi nhiều lần');
  s = {...s, tries: s.tries + 1, busyUntil: Date.now() + BUSY_MS};
  await save(env, id, take, s);
  try {
    const entries = await zipEntries(s.zipUrl!);
    const entry = entries.find(e => /(^|\/)instrumental\.wav$/i.test(e.name));
    if (!entry) throw new Error('Không có file nhạc nền trong kết quả');
    const reader = (await zipStream(s.zipUrl!, entry)).getReader();
    let buf = new Uint8Array(PART_BYTES);
    let fill = 0;
    let parts = 0;
    let bytes = 0;
    const flush = async () => {
      if (!fill) return;
      await env.BLOBS.put(partKey(id, take, parts++), buf.slice(0, fill), {expirationTtl: TTL_SEC});
      bytes += fill;
      fill = 0;
    };
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      let off = 0;
      while (off < value.length) {
        const n = Math.min(value.length - off, PART_BYTES - fill);
        buf.set(value.subarray(off, off + n), fill);
        fill += n;
        off += n;
        if (fill === PART_BYTES) await flush();
      }
    }
    await flush();
    buf = new Uint8Array(0);
    if (entry.size && bytes !== entry.size) throw new Error('Giải nén thiếu dữ liệu');
    s = {...s, status: 'ready', parts, bytes, busyUntil: undefined, error: undefined};
    await save(env, id, take, s);
    return view(s);
  } catch (e) {
    const error = `Lấy nhạc nền lỗi: ${msg(e)}`;
    if (s.tries >= MAX_TRIES) return fail(s, error);
    await save(env, id, take, {...s, busyUntil: undefined, error});
    return view(s);
  }
}

/** File WAV nhac nen, phat lien cac phan. null khi chua co. */
export async function beatResponse(env: Env, id: string, take: string, fileName: string): Promise<Response | null> {
  const s = await env.BLOBS.get<BeatState>(key(id, take), 'json');
  if (s?.status !== 'ready' || !s.parts) return null;
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(ctl) {
      if (i >= s.parts!) return ctl.close();
      const part = await env.BLOBS.get(partKey(id, take, i++), 'arrayBuffer');
      if (!part) return ctl.error(new Error('Thiếu một phần file nhạc nền'));
      ctl.enqueue(new Uint8Array(part));
    },
  });
  return new Response(body, {
    headers: {
      'Content-Type': 'audio/wav',
      'Content-Length': String(s.bytes),
      'Content-Disposition': `attachment; filename="beat.wav"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      'Cache-Control': 'private, max-age=86400',
    },
  });
}

/** Cron: day cac ban dang tach giong / lay nhac nen. */
export async function sweepBeat(env: Env) {
  const list = await env.BLOBS.list<{status?: string}>({prefix: 'beat/', limit: 1000});
  const open = list.keys.filter(x => x.metadata?.status === 'stem' || x.metadata?.status === 'extract').slice(0, 3);
  await Promise.all(
    open.map(x => {
      const [, id, take] = x.name.split('/');
      return advanceBeat(env, id, take).catch(() => {});
    }),
  );
}
