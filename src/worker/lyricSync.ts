// Do moc loi that cho 1 ban nhac (dung cho trang nghe, video lyric va MV).
// Cach lam (da thu tren 5 bai that 2026-12-05, xem HANDOFF):
//   1. Tach giong: RunningHub mureka-ai/stem-song, model audio-separation-1 (~30s, $0.06).
//   2. Lay vocals.wav trong zip bang HTTP Range, doi ve 16 kHz mono.
//   3. Cho 2 ben nghe giong da tach: Whisper large-v2 tren Modal cua minh (slides_app.py /listen, co loi bai lam goi y)
//      va Cloudflare Workers AI @cf/openai/whisper (khong goi y). Can loi tung ben (align.ts), lay ben can duoc nhieu cau hon.
//      Nghe ra duoi 80% loi (hay gap khi nhac dao dai: Whisper bia chu): Modal nghe lai rieng cac doan co giong.
//      Modal chay bat dong bo: gui viec, cho toi LISTEN_WAIT_MS, chua xong thi luot sau hoi tiep. Modal hong thi con Cloudflare.
//   4. RunningHub khong tach duoc (hay bao qua tai): tach tren Modal cua minh (slides_app.py, /stem) roi lam tiep buoc 3.
//   5. Hong het thi tra null: noi goi dung moc uoc luong. Sau RETRY_AFTER_MS co nguoi mo lai thi do lai.
// Chay nhieu luot (task tach giong la bat dong bo): moi luot goi lyricSync() tien them 1 buoc, trang thai luu KV.
import {alignLyrics, type LyricLine, type TimedLine, type TimedWord} from './align';
import {logFail, logSpend, MODAL_T4_USD_PER_SEC} from './spend';
import type {Env} from './pipeline';
import {costOf, isFailure, isSuccess, queryTask, submit, uploadMedia} from './runninghub';
import {voiceFromWav} from './voice';
import {toWhisperWav} from './wav';
import {zipEntries, zipRead} from './zipRange';

const TTL_SEC = 60 * 86400;
const STEM_TIMEOUT_MS = 10 * 60_000;
/** Buoc giai nen + Whisper nang: ghi so lan thu truoc khi chay, qua 2 lan (vd chet vi het CPU) thi bo. */
const MAX_PROCESS_TRIES = 2;
const MAX_STEM_TRIES = 2;
/** Cho Modal nghe loi ngay trong luot nay toi da bao lau, va qua bao lau thi bo, chi dung Cloudflare. */
const LISTEN_WAIT_MS = 20_000;
const LISTEN_POLL_MS = 2_000;
const LISTEN_TIMEOUT_MS = 5 * 60_000;
const HINT_MAX_CHARS = 1000;
/** Do hong thi bao lau sau duoc do lai, va toi da may dot. */
const RETRY_AFTER_MS = 30 * 60_000;
const MAX_ROUNDS = 3;

/** Gui file nhac cua ban len RunningHub tach giong, tra task id. Dung chung voi karaoke. */
export async function submitStem(env: Env, orderId: string, take: string): Promise<string> {
  const audio = await env.BLOBS.getWithMetadata<{contentType?: string}>(`audio/${orderId}/${take}`, 'arrayBuffer');
  if (!audio.value) throw new Error('Không tìm thấy file nhạc');
  const mime = audio.metadata?.contentType ?? 'audio/mpeg';
  const url = await uploadMedia(env.RUNNINGHUB_API_KEY, audio.value, mime, mime.includes('mp4') ? 'song.m4a' : 'song.mp3');
  return submit(env.RUNNINGHUB_API_KEY, 'mureka-ai/stem-song', {url, model: 'audio-separation-1'});
}

/** Nhat ky do moc loi, luu cung trang thai va in ra log cua Worker. Xem bang `node tools/sync_log.mjs <don>`. */
type SyncLog = {
  at: number;
  step: 'gửi tách giọng' | 'tách giọng' | 'nghe lời' | 'xử lý' | 'kết quả';
  /** Ben lam buoc nay. */
  by: 'runninghub' | 'modal' | 'cloudflare' | 'karaoke' | 'app';
  ok: boolean;
  info: string;
  sec?: number;
};
const MAX_LOG = 60;

/** Ten cong cu tach giong, ghi vao `stemBy`. Karaoke cung tach bang RunningHub. */
const STEM_RH = 'RunningHub mureka-ai/stem-song (audio-separation-1)';
const STEM_MODAL = 'Modal Demucs (htdemucs)';

type SyncState = {
  log?: SyncLog[];
  /** Ban nay da tach giong bang gi. Trong: chua tach duoc. */
  stemBy?: string;
  status: 'stem' | 'done';
  task?: string;
  startedAt: number;
  processTries: number;
  costUsd: number;
  /** Ben nao cho ket qua: 'modal' | 'cloudflare' | null (dung uoc luong). Ban do truoc 2027-01 co the la 'openai'. */
  source: string | null;
  note: string;
  lines: TimedLine[] | null;
  /** Link zip tach giong (song 24 gio) va luc lay duoc: karaoke lay nhac nen tu day, khoi tach lai. */
  zipUrl?: string;
  zipAt?: number;
  /** So lan da gui tach giong (thieu = 1). */
  stemTries?: number;
  /** Task tach giong tren Modal (khi RunningHub hong). */
  call?: string;
  callAt?: number;
  /** Viec nghe loi tren Modal. */
  hear?: string;
  hearAt?: number;
  /** Do hong luc nao va da hong may dot. */
  failedAt?: number;
  rounds?: number;
};

export type SyncResult = {state: 'running'} | {state: 'done'; timed: TimedLine[] | null; note: string; source: string | null};

const key = (orderId: string, take: string) => `sync/${orderId}/${take}`;

const canListen = (env: Env) => !!(env.SLIDES_URL && env.SVC_TOKEN);
export const canSync = (env: Env) => canListen(env) || !!env.AI;

async function save(env: Env, k: string, s: SyncState) {
  // metadata de cron liet ke cac ban dang cho ma khong phai doc tung key
  await env.BLOBS.put(k, JSON.stringify(s), {expirationTtl: TTL_SEC, metadata: {status: s.status}});
}

function entry(orderId: string, take: string, step: SyncLog['step'], by: SyncLog['by'], ok: boolean, info: string, since?: number): SyncLog {
  const e: SyncLog = {at: Date.now(), step, by, ok, info: info.slice(0, 300), ...(since ? {sec: Math.round((Date.now() - since) / 100) / 10} : {})};
  console[ok ? 'log' : 'warn'](JSON.stringify({log: 'lyric-sync', order: orderId, take, ...e}));
  return e;
}

/** Lan do truoc hong va da qua luc cho: coi nhu chua do. */
const stale = (s: SyncState) => s.status === 'done' && !s.lines && (s.rounds ?? 0) < MAX_ROUNDS && Date.now() - (s.failedAt ?? 0) > RETRY_AFTER_MS;

/** Doc ket qua da co, khong goi gi them. */
export async function syncResult(env: Env, orderId: string, take: string): Promise<SyncResult | null> {
  const s = await env.BLOBS.get<SyncState>(key(orderId, take), 'json');
  if (!s || stale(s)) return null;
  return s.status === 'done' ? {state: 'done', timed: s.lines, note: s.note, source: s.source} : {state: 'running'};
}

/** Task tach giong cua buoc do moc loi khi dang cho (de karaoke doc chung ket qua, khong gui task thu 2). */
export async function syncStemTask(env: Env, orderId: string, take: string): Promise<string | null> {
  const s = await env.BLOBS.get<SyncState>(key(orderId, take), 'json');
  return s?.status === 'stem' && s.task ? s.task : null;
}

/**
 * Karaoke vua tach giong ban nay xong: neu buoc do moc loi chua co ket qua do (dang cho task hoac da dung uoc luong),
 * mo lai voi zip nay de do. Cron (sweepSync) lam tiep.
 */
export async function adoptStemZip(env: Env, orderId: string, take: string, zipUrl: string) {
  if (!canSync(env)) return;
  const k = key(orderId, take);
  const s = await env.BLOBS.get<SyncState>(k, 'json');
  if ((s?.status === 'done' && s.lines) || (s?.zipUrl && s.status === 'stem')) return;
  const base: SyncState = {status: 'stem', startedAt: Date.now(), processTries: 0, costUsd: 0, source: null, note: '', lines: null};
  const log = [...(s?.log ?? []), entry(orderId, take, 'tách giọng', 'karaoke', true, `dùng chung bản tách của karaoke, ${STEM_RH}`)].slice(-MAX_LOG);
  await save(env, k, {...base, ...(s?.status === 'stem' ? s : {}), status: 'stem', zipUrl, zipAt: Date.now(), stemBy: STEM_RH, log});
}

/** Link zip tach giong con dung duoc (RunningHub giu 24 gio, chua 20 gio cho chac). */
export async function freshStemZip(env: Env, orderId: string, take: string): Promise<string | null> {
  const s = await env.BLOBS.get<SyncState>(key(orderId, take), 'json');
  return s?.zipUrl && Date.now() - (s.zipAt ?? 0) < 20 * 3600_000 ? s.zipUrl : null;
}

/** Tien them 1 buoc. `lines` la loi bai. Do dai bai lay tu file giong tach. */
export async function lyricSync(env: Env, orderId: string, take: string, lines: LyricLine[]): Promise<SyncResult> {
  const k = key(orderId, take);
  let s = await env.BLOBS.get<SyncState>(k, 'json');
  const rounds = s?.rounds ?? 0;
  // Giu nhat ky qua ca cac dot do lai
  const log = s?.log ?? [];
  const note = (...a: [SyncLog['step'], SyncLog['by'], boolean, string, number?]) => log.push(entry(orderId, take, ...a));
  const put = (st: SyncState) => save(env, k, {...st, log: log.slice(-MAX_LOG)});
  if (s && stale(s)) s = null;
  if (s?.status === 'done') return {state: 'done', timed: s.lines, note: s.note, source: s.source};
  const done = async (st: SyncState, timed: TimedLine[] | null, source: string | null, why: string): Promise<SyncResult> => {
    note('kết quả', 'app', !!timed, timed ? `tách bằng ${st.stemBy ?? 'không rõ'}, dùng mốc của ${source} (${why})` : `đợt ${rounds + 1}/${MAX_ROUNDS} hỏng, dùng mốc ước lượng: ${why}`, st.startedAt);
    await put({...st, status: 'done', lines: timed, source, note: why, ...(timed ? {} : {failedAt: Date.now(), rounds: rounds + 1})});
    return {state: 'done', timed, note: why, source};
  };
  const blank: SyncState = {status: 'stem', startedAt: Date.now(), processTries: 0, costUsd: 0, source: null, note: '', lines: null, rounds};
  /** RunningHub khong tach duoc: tach tren Modal. */
  const toModal = async (st: SyncState, why: string): Promise<SyncResult> => {
    try {
      const call = await modalStem(env, orderId, take);
      note('gửi tách giọng', 'modal', true, `${STEM_MODAL}, việc ${call}`);
      await put({...st, task: undefined, zipUrl: undefined, stemBy: undefined, call, callAt: Date.now(), processTries: 0, note: why});
      return {state: 'running'};
    } catch (e) {
      note('gửi tách giọng', 'modal', false, msg(e));
      return done(st, null, null, `${why}; Modal: ${msg(e)}`);
    }
  };
  if (!canSync(env)) return done(blank, null, null, 'Chưa cấu hình Whisper, dùng mốc ước lượng');

  // 1. Gui task tach giong
  if (!s) {
    try {
      const task = await submitStem(env, orderId, take);
      note('gửi tách giọng', 'runninghub', true, `lần 1, task ${task}`);
      await put({...blank, task});
      return {state: 'running'};
    } catch (e) {
      note('gửi tách giọng', 'runninghub', false, `lần 1: ${msg(e)}`);
      return toModal(blank, `Tách giọng lỗi: ${msg(e)}`);
    }
  }

  // Modal dang nghe loi: chua xong thi thoi, khoi tai lai giong tach
  let heard: Heard | 'running' = 'running';
  if (s.hear) {
    heard = await listenResult(env, s.hear).catch(() => 'running' as const);
    if (heard === 'running' && Date.now() - s.hearAt! < LISTEN_TIMEOUT_MS) return {state: 'running'};
  }

  // 2. Cho tach giong xong
  // Da co zip (karaoke tach giong ban nay va gui sang) thi khoi hoi task
  let zipUrl = s.zipUrl && Date.now() - (s.zipAt ?? 0) < 20 * 3600_000 ? s.zipUrl : null;
  let modalWav: Uint8Array | null = null;
  if (!zipUrl && s.call) {
    let pollError = '';
    const r = await modalStemResult(env, s.call).catch(e => {
      pollError = msg(e);
      return 'running' as const;
    });
    if (r === 'running') {
      const late = Date.now() - (s.callAt ?? 0) > STEM_TIMEOUT_MS;
      if (late) note('tách giọng', 'modal', false, `quá ${STEM_TIMEOUT_MS / 60_000} phút${pollError ? `, hỏi kết quả lỗi: ${pollError}` : ''}, việc ${s.call}`, s.callAt);
      else if (pollError) console.warn(JSON.stringify({log: 'lyric-sync', order: orderId, take, step: 'tách giọng', by: 'modal', ok: false, info: `hỏi kết quả lỗi, thử lại sau: ${pollError}`}));
      return late ? done(s, null, null, `${s.note}; Modal tách giọng quá lâu`) : {state: 'running'};
    }
    if ('failed' in r) {
      note('tách giọng', 'modal', false, `${r.failed}, việc ${s.call}`, s.callAt);
      return done(s, null, null, `${s.note}; Modal tách giọng lỗi`);
    }
    modalWav = r;
    s = {...s, stemBy: STEM_MODAL};
    if (!s.processTries && !s.hear) note('tách giọng', 'modal', true, `${STEM_MODAL}, việc ${s.call}`, s.callAt);
  } else if (!zipUrl) {
    const res = await queryTask(env.RUNNINGHUB_API_KEY, s.task!);
    if (isFailure(res.status)) {
      note('tách giọng', 'runninghub', false, `lần ${s.stemTries ?? 1}: ${res.errorMessage || res.status}, task ${s.task}`, s.startedAt);
      await logFail(env, 'runninghub', 'stem', new Error(res.errorMessage || res.status), Date.now() - s.startedAt);
      // RunningHub hay bao qua tai: gui lai 1 lan truoc khi chiu dung moc uoc luong
      if ((s.stemTries ?? 1) < MAX_STEM_TRIES) {
        try {
          const task = await submitStem(env, orderId, take);
          note('gửi tách giọng', 'runninghub', true, `lần ${(s.stemTries ?? 1) + 1}, task ${task}`);
          await put({...s, task, startedAt: Date.now(), stemTries: (s.stemTries ?? 1) + 1});
          return {state: 'running'};
        } catch (e) {
          // roi xuong Modal
          note('gửi tách giọng', 'runninghub', false, `lần ${(s.stemTries ?? 1) + 1}: ${msg(e)}`);
        }
      }
      return toModal(s, `Tách giọng lỗi: ${res.errorMessage || res.status}`);
    }
    if (!isSuccess(res.status)) {
      if (Date.now() - s.startedAt > STEM_TIMEOUT_MS) {
        note('tách giọng', 'runninghub', false, `quá ${STEM_TIMEOUT_MS / 60_000} phút, task ${s.task}`, s.startedAt);
        return toModal(s, 'Tách giọng quá lâu');
      }
      return {state: 'running'};
    }
    zipUrl = (res.results ?? []).map(r => r.url || r.outputUrl).find(Boolean) ?? null;
    note('tách giọng', 'runninghub', !!zipUrl, `${zipUrl ? '' : 'không trả file, '}${STEM_RH}, task ${s.task}`, s.startedAt);
    await logSpend(env, 'runninghub', 'stem', costOf(res), undefined, Date.now() - s.startedAt);
    s = {...s, costUsd: costOf(res), ...(zipUrl ? {zipUrl, zipAt: Date.now(), stemBy: STEM_RH} : {})};
  }
  if (s.processTries >= MAX_PROCESS_TRIES) return done(s, null, null, 'Xử lý giọng tách lỗi nhiều lần');
  s = {...s, processTries: s.processTries + 1};
  await put(s);

  // 3. Lay giong, cho 2 ben nghe
  try {
    const wav = modalWav ?? toWhisperWav(await vocalsOf(zipUrl));
    const duration = (wav.length - 44) / 2 / 16000;
    // Nang luong giong tach: chinh moc dau cau va tung chu (Whisper tra moc som, xem voice.ts)
    const voice = voiceFromWav(wav);
    if (!s.hear && canListen(env)) {
      try {
        const hear = await sendListen(env, `${orderId}/${take}`, wav, lines.map(l => l.text).join('\n'), voice.pieces());
        s = {...s, hear, hearAt: Date.now()};
        await put(s);
        while (heard === 'running' && Date.now() - s.hearAt! < LISTEN_WAIT_MS) {
          await new Promise(r => setTimeout(r, LISTEN_POLL_MS));
          heard = await listenResult(env, hear).catch(() => 'running' as const);
        }
        if (heard === 'running') {
          // Luot nay khong hong: khong tinh vao so lan thu
          await put({...s, processTries: s.processTries - 1});
          return {state: 'running'};
        }
      } catch (e) {
        heard = {failed: msg(e)};
      }
    }
    const lv2: Heard = !canListen(env) ? {failed: 'chưa cấu hình'} : heard === 'running' ? {failed: `quá ${LISTEN_TIMEOUT_MS / 60_000} phút`} : heard;
    const ms = s.hearAt ? Date.now() - s.hearAt : undefined;
    if (!('failed' in lv2)) await logSpend(env, 'modal', 'whisper', lv2.sec * MODAL_T4_USD_PER_SEC, undefined, lv2.sec * 1000);
    else if (canListen(env)) await logFail(env, 'modal', 'whisper', new Error(lv2.failed), ms);
    const t0 = Date.now();
    const cf = env.AI ? await cloudflareWords(env.AI, wav).catch(e => ({failed: msg(e)})) : {failed: 'không có binding AI'};

    const total = lines.length;
    const count = (t: TimedLine[] | null) => (t ? t.filter(l => l.measured).length : 0);
    const ratio = (t: TimedLine[] | null) => (t?.length ? count(t) / t.length : 0);
    const align = (by: 'modal' | 'cloudflare', words: TimedWord[], what: string, since?: number) => {
      const timed = alignLyrics(lines, words, duration, voice);
      note('nghe lời', by, count(timed) > 0, `${what}nghe được ${words.length} chữ, khớp ${count(timed)}/${total} câu`, since);
      return timed;
    };
    const parts = modalWav ? ['tách bằng Modal'] : [];
    let best: TimedLine[] | null = null;
    if ('failed' in lv2) {
      note('nghe lời', 'modal', false, lv2.failed, s.hearAt);
      parts.push('Modal lỗi');
    } else {
      best = align('modal', lv2.words, '', s.hearAt);
      parts.push(`Modal ${count(best)}/${total}`);
      if (lv2.again) {
        const again = align('modal', lv2.again, 'nghe lại các đoạn có giọng: ', s.hearAt);
        parts.push(`nghe lại theo đoạn ${count(again)}/${again?.length ?? total}`);
        // Hon ve so cau, hoac bang nhau ma it cau phai doan hon
        if (count(again) > count(best) || (count(again) === count(best) && ratio(again) > ratio(best))) best = again;
      }
    }
    let tCf: TimedLine[] | null = null;
    if ('failed' in cf) {
      note('nghe lời', 'cloudflare', false, cf.failed, t0);
      parts.push('Cloudflare lỗi');
    } else {
      tCf = align('cloudflare', cf, '', t0);
      parts.push(`Cloudflare ${count(tCf)}/${total}`);
    }
    if (!count(best) && !count(tCf)) return done(s, null, null, `Không khớp được lời (${parts.join(', ')})`);
    // Bang nhau thi uu tien Modal (co loi bai lam goi y, chu dung hon)
    return count(best) >= count(tCf) ? done(s, best, 'modal', parts.join(', ')) : done(s, tCf, 'cloudflare', parts.join(', '));
  } catch (e) {
    const why = `Xử lý giọng tách lỗi: ${msg(e)}`;
    note('xử lý', 'app', false, `lần ${s.processTries}/${MAX_PROCESS_TRIES}: ${msg(e)}`);
    if (s.processTries >= MAX_PROCESS_TRIES) return done(s, null, null, why);
    await put({...s, note: why});
    return {state: 'running'};
  }
}

/** `again`: moc khi nghe rieng cac doan co giong, chi co khi luot dau nghe ra it loi. `sec`: giay GPU. */
type Heard = {words: TimedWord[]; again: TimedWord[] | null; sec: number} | {failed: string};

/** Gui giong tach cho Whisper large-v2 tren Modal, kem loi bai lam goi y (giam bia chu rat nhieu). */
async function sendListen(env: Env, ref: string, wav: Uint8Array, hint: string, pieces: [number, number][]): Promise<string> {
  const fd = new FormData();
  fd.set('file', new Blob([wav as Uint8Array<ArrayBuffer>], {type: 'audio/wav'}), 'voice.wav');
  fd.set('hint', hint.slice(0, HINT_MAX_CHARS));
  fd.set('pieces', JSON.stringify(pieces));
  const r = await modalApi(env, `/listen?ref=${encodeURIComponent(ref)}`, {method: 'POST', body: fd});
  const data = (await r.json().catch(() => ({}))) as {callId?: string};
  if (!r.ok || !data.callId) throw new Error(`lỗi ${r.status}`);
  return data.callId;
}
async function listenResult(env: Env, call: string): Promise<Heard | 'running'> {
  const r = await modalApi(env, `/listen/${encodeURIComponent(call)}`);
  if (r.status === 202) return 'running';
  const data = (await r.json().catch(() => ({}))) as {words?: TimedWord[]; again?: TimedWord[] | null; sec?: number; detail?: string};
  if (r.status === 422 || r.status === 404) return {failed: `${r.status} ${data.detail ?? ''}`.trim()};
  if (!r.ok || !Array.isArray(data.words)) throw new Error(`lỗi ${r.status}`);
  return {words: data.words, again: data.again ?? null, sec: Number(data.sec) || 0};
}

async function vocalsOf(zipUrl: string | null) {
  if (!zipUrl) throw new Error('Tách giọng không trả file');
  const entry = (await zipEntries(zipUrl)).find(e => /(^|\/)vocals?\.wav$/i.test(e.name));
  if (!entry) throw new Error('Không có file giọng trong kết quả');
  return zipRead(zipUrl, entry);
}

const modalApi = (env: Env, path: string, init: RequestInit = {}) => {
  if (!env.SLIDES_URL || !env.SVC_TOKEN) throw new Error('chưa cấu hình');
  return fetch(`${env.SLIDES_URL.replace(/\/+$/, '')}${path}`, {...init, headers: {Authorization: `Bearer ${env.SVC_TOKEN}`}, signal: AbortSignal.timeout(60_000)});
};
async function modalStem(env: Env, orderId: string, take: string): Promise<string> {
  const song = await env.BLOBS.get(`audio/${orderId}/${take}`, 'arrayBuffer');
  if (!song) throw new Error('Không tìm thấy file nhạc');
  const r = await modalApi(env, `/stem?ref=${encodeURIComponent(`${orderId}/${take}`)}`, {method: 'POST', body: song});
  const data = (await r.json().catch(() => ({}))) as {callId?: string};
  if (!r.ok || !data.callId) throw new Error(`lỗi ${r.status}`);
  return data.callId;
}
/** WAV 16 kHz mono, header 44 byte (cung dang voi toWhisperWav). */
async function modalStemResult(env: Env, call: string): Promise<Uint8Array | 'running' | {failed: string}> {
  const r = await modalApi(env, `/stem/${encodeURIComponent(call)}`);
  if (r.status === 202) return 'running';
  if (r.status === 422 || r.status === 404) return {failed: `${r.status} ${((await r.json().catch(() => ({}))) as {detail?: string}).detail ?? ''}`.trim()};
  if (!r.ok) throw new Error(`lỗi ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

/** Cron: day cac ban dang cho tach giong. `linesOf` lay loi bai cua don. */
export async function sweepSync(env: Env, linesOf: (orderId: string, take: string) => Promise<LyricLine[] | null>) {
  const list = await env.BLOBS.list<{status?: string}>({prefix: 'sync/', limit: 1000});
  const open = list.keys.filter(x => x.metadata?.status === 'stem').slice(0, 5);
  await Promise.all(
    open.map(async x => {
      const [, orderId, take] = x.name.split('/');
      const lines = await linesOf(orderId, take);
      if (lines) await lyricSync(env, orderId, take, lines).catch(e => void entry(orderId, take, 'xử lý', 'app', false, `cron: ${msg(e)}`));
    }),
  );
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

/** Cloudflare Workers AI whisper (ban cu): tra moc tung chu, khong nhan loi goi y. */
async function cloudflareWords(ai: Ai, wav: Uint8Array): Promise<TimedWord[]> {
  const out: any = await ai.run('@cf/openai/whisper' as any, {audio: Array.from(wav)} as any);
  return (Array.isArray(out?.words) ? out.words : []).map((w: any) => ({word: String(w.word), start: Number(w.start), end: Number(w.end)}));
}
