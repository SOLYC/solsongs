// "Video ban hat" (mua them): 1 anh chan dung -> cac clip 5-15 giay, 3 goc may luan phien -> ghep voi nhac goc.
// Trang thai la JSON trong orders.sing_video, khoa sing_busy. File o KV: singphoto/, singclip/, singmp4/<order>/...
// Cat nhac va ghep hinh tren Modal (tools/modal/lipsync_app.py). Buoc day chay trong GET /sing va cron.
//
// Anh khach la tham chieu truc tiep. Don cu (truoc 2026-12-23) quay tu to nhan vat ve san (singsheet/): quay lai van dung to do.
// Don quay truoc 2026-12-25 (shoot.model trong) dung HappyWan, 3 doan dai toi 44 giay: quay lai van dung HappyWan.
// Thu tu: timing -> prep (cat nhac) -> shoot (cac clip cung luc) -> join -> save -> ready | failed.
import type {Answers} from '../shared/catalog';
import {angleOf, CAMERAS, planCuts, planRange, SING_MAX_SEC, SING_MIN_SEC, SING_PHOTO_BYTES, SING_PHOTOS_MAX, SING_RESHOOTS, STUDIOS,
  type Sex, type SingStage, type SingView} from '../shared/singVideo';
import {askLlm} from './llm';
import {suspect, type SyncWindow} from '../shared/singLab';
import {canSync, syncResult} from './lyricSync';
import {type Brief, getRow, lyricsOf, sentTake, type Env, type OrderRow} from './pipeline';
import {costOf, type H3Resolution, isBalanceError, isBusyError, isFailure, isSuccess, keepRaw, outputsOf, queryTask, RhError, submitHailuoH3, submitHappyWan, uploadMedia} from './runninghub';
import {cameraPrompt, FACE_CHECK_PROMPT, FACE_CHECK_SYSTEM, h3Prompt} from './singerPrompts';
import {PART, partsResponse, sendVideoReady, type Signer, videoName} from './slideshow';
import {kickSync, songTiming} from './timing';
import {canAfford, markShort} from './wallet';
import {logFail, logSpend} from './spend';

const LOCK_MS = 90_000;
const STEP_BUDGET_MS = 25_000;
/** waitUntil bi ngat ~30s sau khi tra loi: mot phan 16 MB mat 3-16s, nen qua moc nay thi de luot sau gui tiep. */
const SEND_BUDGET_MS = 15_000;
const SEND_TRIES = 12;
const MODAL_TIMEOUT_MS = 60_000;
const TIMING_WAIT_MS = 8 * 60_000;
/** Ca lan quay qua thoi gian nay thi bao loi. */
const SHOOT_TIMEOUT_MS = 90 * 60_000;
/** Moi clip tu quay lai khi loi, toi da chung nay lan gui trong 1 luot. */
const CAM_TRIES = 3;
/** Tong so lan gui quay cua ca don (chan ton tien khi loi lap lai). */
const submitsMax = (v?: Shoot) => (v?.model === 'h3' ? 30 : 9);
/** Gia model moi giay (USD), chi de uoc tinh truoc khi quay. */
const USD_PER_SEC = {'768P': 0.077, '2K': 0.12, happywan: 0.13};
/** Do phan giai clip H3 cua don moi. */
const H3_RES: H3Resolution = '768P';
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** Tu `size` tro di chi de xem lai o trang Xuong video (singLab.ts); clip quay truoc 2026-12-24 khong co. */
type Clip = {id: string; parts: number; size?: number; task?: string; cost?: number; from?: number; to?: number; sync?: SyncWindow[]; /** Nhan vien da xem va cho giao du may nghi lech. */ passed?: boolean};
type Cam = {tries: number; at?: number; task?: string; clip?: Clip; error?: string};
type Shoot = {
  /** Trong: don cu, quay bang HappyWan. */
  model?: 'h3';
  /** Trong: don H3 quay 2K truoc 2026-12-26, quay lai van 2K de cac clip cung co. */
  res?: H3Resolution;
  stage: SingStage; jobId: string; startedAt: number; take: string; dur: number; start: number; end: number; studio: string;
  /** Anh khach va mo ta trang phuc (dung chung cho 3 goc). `sheet`: chi don cu. */
  photo?: string; look?: string; sheet?: string;
  points?: number[]; secs?: number[]; cams: Cam[]; refs?: string[]; joinTries: number; sent?: string[]; sendTries?: number; callId?: string; size?: number; height?: number; parts?: number; saved?: number; error?: string;
  /** May nghi lech mieng o cac clip nay: giu lai cho nguoi duyet truoc khi giao. */
  review?: {at: number; cams: number[]};
  /** Luc video toi tay khach, de do thoi gian lam. */
  doneAt?: number;
  /** Luc bao loi, de watchdog dem video hong gan day. */
  failedAt?: number;
};
export const h3Res = (v: Pick<Shoot, 'res'>): H3Resolution => v.res ?? '2K';
/** Prompt cua clip thu i, dung cho ca luc quay va trang Xuong video. */
export const promptOf = (v: Shoot, i: number) => (v.model === 'h3' ? h3Prompt(angleOf(i), v.look) : cameraPrompt(i, v.photo ? {look: v.look} : null));
export type State = {
  /** Tang moi khi khach xoa: buoc dang chay cua ban cu bi bo. */
  gen: number;
  /** Con viec dang chay (cron tim theo chuoi nay). */
  active: boolean;
  photo?: string;
  photos: number;
  /** Trang phuc, toc, phu kien thay trong anh (AI soat anh ghi lai), chi dung trong prompt. */
  look?: string;
  /** Giong hop voi nguoi trong anh (AI soat anh doan). Trong: khong chac, hoac anh gui truoc 2026-12-26. */
  presents?: Sex;
  consentAt?: number;
  /** Chi don cu: to nhan vat da ve. */
  sheet?: {id: string};
  studio?: string;
  shoot?: Shoot;
  submits: number;
  reshoots: number;
  file?: {jobId: string; size: number; height?: number; parts: number; dur: number; start: number; end: number};
  onShare: boolean;
  deleted?: boolean;
  emailed?: boolean;
  cost: number;
};

export class SingError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 409 | 413 | 422 | 503 = 400) {
    super(message);
  }
}

const fail = (m: string): never => {
  throw new Error(m);
};
const rid = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => (b % 36).toString(36)).join('');
export const key = {
  photo: (o: string, id: string) => `singphoto/${o}/${id}`,
  sheet: (o: string, id: string) => `singsheet/${o}/${id}`,
  clip: (o: string, id: string, i: number) => `singclip/${o}/${id}/${i}`,
  /** Prompt da gui cua mot lan quay; nam trong singclip/ de xoa cung clip. */
  prompt: (o: string, task: string) => `singclip/${o}/prompt-${task}`,
  mp4: (o: string, job: string, i: number) => `singmp4/${o}/${job}/${i}`,
};
const shooting = (s: State) => !!s.shoot && s.shoot.stage !== 'ready' && s.shoot.stage !== 'failed';
export const singConfigured = (env: Env) => !!(env.LIPSYNC_URL && env.SVC_TOKEN && env.RUNNINGHUB_API_KEY);

export function readState(row: Pick<OrderRow, 'sing_video'>): State {
  if (row.sing_video) {
    try {
      return JSON.parse(row.sing_video) as State;
    } catch {
      /* hong thi lam lai tu dau */
    }
  }
  return {gen: 0, active: false, photos: 0, submits: 0, reshoots: 0, onShare: false, cost: 0};
}

function occasionOf(row: OrderRow) {
  try {
    const o = String((JSON.parse(row.answers) as Answers).occ ?? '');
    return STUDIOS.includes(o) ? o : 'khong_ly_do';
  } catch {
    return 'khong_ly_do';
  }
}

/** Ghi co dieu kien: chi khi trang thai chua ai doi tu luc doc. Bam 2 lan lien khong quay 2 lan. */
async function swap(env: Env, row: OrderRow, s: State) {
  s.active = shooting(s) && s.shoot!.stage !== 'review'; // cho nguoi duyet thi cron khong can day
  const next = JSON.stringify(s);
  const r = await env.DB.prepare('UPDATE orders SET sing_video = ?, updated_at = ? WHERE id = ? AND sing_video IS ?').bind(next, Date.now(), row.id, row.sing_video ?? null).run();
  if (r.meta.changes !== 1) return false;
  row.sing_video = next;
  return true;
}
/** Doi trang thai tu thao tac cua khach; dung do voi buoc day thi doc lai va thu tiep. */
async function mutate(env: Env, id: string, fn: (s: State, row: OrderRow) => void) {
  for (let i = 0; i < 4; i++) {
    const row = (await getRow(env, id)) ?? fail('Không có đơn');
    const s = readState(row);
    fn(s, row);
    if (await swap(env, row, s)) return s;
  }
  throw new SingError('Hệ thống đang xử lý, bạn thử lại sau vài giây nhé.', 409);
}

// ── Thao tac cua khach ────────────────────────────────────────────────────────────────────────────

const editable = (s: State) => {
  if (s.deleted) throw new SingError('Video này đã được xoá.', 409);
  if (shooting(s)) throw new SingError('Video đang được quay, chờ xong rồi đổi nhé.', 409);
  if (s.file) throw new SingError('Video đã quay xong. Bạn có thể quay lại một góc máy.', 409);
};

type FaceCheck = {faces?: unknown; clear?: unknown; mouth?: unknown; large?: unknown; real?: unknown; look?: unknown; presents?: unknown};
/** Vi sao anh chua dung duoc, null neu dung duoc. */
export function photoProblem(c: FaceCheck): string | null {
  const n = Number(c.faces);
  if (!Number.isFinite(n) || n < 1) return 'Không thấy khuôn mặt trong ảnh. Bạn chọn ảnh chân dung rõ mặt nhé.';
  if (n > 1) return `Ảnh này có ${n} khuôn mặt. Hãy chọn ảnh chỉ có một người, hoặc cắt ảnh lại.`;
  if (c.real === false) return 'Hãy dùng ảnh chụp người thật, không dùng tranh vẽ hoặc ảnh hoạt hình.';
  if (c.mouth === false) return 'Miệng hoặc mắt đang bị che. Hãy chọn ảnh không đeo khẩu trang, kính đen.';
  if (c.large === false) return 'Khuôn mặt trong ảnh quá nhỏ. Hãy chọn ảnh chụp gần hơn.';
  if (c.clear === false) return 'Ảnh hơi mờ hoặc quá tối. Hãy chọn ảnh rõ hơn.';
  return null;
}

/** Mo ta trang phuc la chu AI viet tu anh khach: gop 1 dong, cat ngan truoc khi dua vao prompt. */
const cleanLook = (x: unknown) => (typeof x === 'string' ? x.replace(/[\s"`]+/g, ' ').trim().slice(0, 400) : '') || undefined;

function toBase64(b: ArrayBuffer) {
  const u = new Uint8Array(b);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function setPhoto(env: Env, row: OrderRow, bytes: ArrayBuffer, type: string) {
  editable(readState(row));
  if (!PHOTO_TYPES.has(type)) throw new SingError('Chỉ nhận ảnh JPG, PNG hoặc WebP.');
  if (!bytes.byteLength || bytes.byteLength > SING_PHOTO_BYTES) throw new SingError('Ảnh quá lớn.', 413);
  // Tinh luot truoc khi goi AI xem anh
  await mutate(env, row.id, s => {
    editable(s);
    if (s.photos >= SING_PHOTOS_MAX) throw new SingError('Bạn đã thử quá nhiều ảnh cho bài này.', 409);
    s.photos++;
  });
  let check: FaceCheck;
  try {
    const out = await askLlm(env, 'vision', {system: FACE_CHECK_SYSTEM, user: FACE_CHECK_PROMPT, imageUrl: `data:${type};base64,${toBase64(bytes)}`});
    check = JSON.parse(out.text.slice(out.text.indexOf('{'), out.text.lastIndexOf('}') + 1)) as FaceCheck;
  } catch {
    throw new SingError('Chưa kiểm tra được ảnh, bạn thử lại sau ít phút nhé.', 503);
  }
  const problem = photoProblem(check);
  if (problem) throw new SingError(problem, 422);
  const id = rid(16);
  await env.BLOBS.put(key.photo(row.id, id), bytes, {metadata: {contentType: type}});
  let old: string[] = [];
  await mutate(env, row.id, s => {
    editable(s);
    old = [s.photo && key.photo(row.id, s.photo), s.sheet && key.sheet(row.id, s.sheet.id)].filter((x): x is string => !!x);
    s.photo = id;
    s.look = cleanLook(check.look);
    s.presents = check.presents === 'male' || check.presents === 'female' ? check.presents : undefined;
    s.sheet = undefined;
    s.consentAt = undefined;
  });
  await Promise.all(old.map(k => env.BLOBS.delete(k)));
}

/** Giong hat cua bai khac voi nguoi trong anh. Song ca hoac khong doan chac thi null. */
function voiceClash(row: OrderRow, s: State): SingView['clash'] {
  const song = (JSON.parse(row.brief) as Partial<Brief>).voice;
  return s.photo && s.presents && (song === 'male' || song === 'female') && song !== s.presents ? {song, photo: s.presents} : null;
}

/** Khach xac nhan 2 o ve nguoi trong anh; doi anh thi phai xac nhan lai. */
export async function confirmPhoto(env: Env, row: OrderRow, body: {consent?: unknown; adult?: unknown; keepPhoto?: unknown}) {
  await mutate(env, row.id, s => {
    editable(s);
    if (!s.photo) throw new SingError('Bạn tải ảnh lên trước nhé.');
    if (body.consent !== true || body.adult !== true) throw new SingError('Bạn cần đánh dấu cả hai ô xác nhận về người trong ảnh.');
    if (voiceClash(row, s) && body.keepPhoto !== true) throw new SingError('Giọng hát của bài và người trong ảnh có vẻ không khớp. Bạn đổi ảnh, hoặc chọn vẫn dùng ảnh này nhé.', 409);
    s.consentAt = Date.now();
  });
}

export async function updateSing(env: Env, row: OrderRow, body: {studio?: unknown; onShare?: unknown}) {
  await mutate(env, row.id, s => {
    if (typeof body.studio === 'string' && STUDIOS.includes(body.studio)) {
      editable(s);
      s.studio = body.studio;
    }
    if (typeof body.onShare === 'boolean') s.onShare = body.onShare && !!s.file;
  });
}

/** Tien con phai tra cho cac clip chua co hinh. Chua chia doan thi tinh theo ca doan hat, du ra vai giay lam tron. */
function moneyLeft(v: Pick<Shoot, 'model' | 'res' | 'points' | 'start' | 'end' | 'cams'>): number {
  const p = v.points;
  const secs = p ? p.slice(1).reduce((n, x, i) => n + (v.cams[i]?.clip ? 0 : Math.ceil(x - p[i] - 0.01)), 0) : Math.ceil(v.end - v.start) + 5;
  return secs * USD_PER_SEC[v.model === 'h3' ? h3Res(v) : 'happywan'];
}
/** Vi phai du cho ca video nay va cac video dang quay do (model chi tru tien khi clip xong). */
async function checkMoney(env: Env, id: string, need: number) {
  const {results} = await env.DB.prepare(`SELECT sing_video FROM orders WHERE sing_video LIKE '%"active":true%' AND id != ?`).bind(id).all<Pick<OrderRow, 'sing_video'>>();
  const others = results.reduce((n, r) => {
    const v = readState(r).shoot;
    return n + (v ? moneyLeft(v) : 0);
  }, 0);
  if (!(await canAfford(env, need + others))) throw new SingError(RESTING, 503);
}
const RESTING = 'Phòng quay đang tạm nghỉ. Bạn chưa mất lượt nào, thử lại sau ít giờ nhé.';
const outOfMoney = (v?: Shoot) => !!v?.error && isBalanceError(new Error(v.error));

/** Lan truoc quay do cung ban nhac, doan, anh va phong thu: giu duoc cac clip da xong. */
const sameShoot = (p: Shoot | undefined, o: {take: string; start: number; photo?: string; studio: string}) =>
  p?.model === 'h3' && !!p.points && p.take === o.take && p.start === o.start && p.photo === o.photo && p.studio === o.studio;

export async function startShoot(env: Env, row: OrderRow, body: {start?: unknown; dur?: unknown}) {
  if (!singConfigured(env)) throw new SingError('Tính năng đang bảo trì, bạn thử lại sau nhé.', 503);
  const dur = Number(body.dur);
  const from = Number(body.start);
  if (!(dur >= SING_MIN_SEC && dur < 900) || !(from >= 0 && from < dur)) throw new SingError('Đoạn hát không hợp lệ.');
  const take = sentTake(row);
  const timing = await songTiming(env, row.id, take, dur, lyricsOf(row, take), () => {});
  const range = planRange(timing.lines, dur, from);
  const now = readState(row);
  const studio = now.studio ?? occasionOf(row);
  if (now.photo && now.consentAt && !shooting(now)) {
    const kept = sameShoot(now.shoot, {take, start: range.start, photo: now.photo, studio}) ? now.shoot! : null;
    await checkMoney(env, row.id, moneyLeft(kept ?? {model: 'h3', res: H3_RES, ...range, points: [range.start, ...planCuts(timing.lines, range.start, range.end), range.end], cams: []}));
  }
  await mutate(env, row.id, s => {
    editable(s);
    // Ban dau vi het tien van bi tinh luot: tra lai cho don cu
    if (outOfMoney(s.shoot) && !s.shoot!.cams.some(c => c.clip)) s.submits = 0;
    if (!s.photo || !s.consentAt) throw new SingError('Bạn tải ảnh và xác nhận trước khi quay nhé.', 409);
    if (s.submits >= submitsMax({model: 'h3'} as Shoot)) throw new SingError('Đã thử quay quá nhiều lần. Bạn liên hệ Solsong để được hỗ trợ nhé.', 409);
    // Lan truoc loi giua chung, cung doan va phong thu: giu cac goc da quay xong
    const p = s.shoot;
    const same = sameShoot(p, {take, start: range.start, photo: s.photo, studio: s.studio ?? occasionOf(row)});
    s.shoot = {
      model: 'h3', res: same ? p!.res : H3_RES, stage: 'timing', jobId: rid(20), startedAt: Date.now(), take, dur, ...range, studio: s.studio ?? occasionOf(row), photo: s.photo, look: s.look,
      points: same ? p!.points : undefined, cams: same ? p!.cams.map(c => ({tries: 0, clip: c.clip})) : [], joinTries: 0,
    };
  });
  await kickSync(env, row.id, take, lyricsOf(row, take)).catch(() => {});
}

/** Quay lai 1 goc (moi doan cua goc do) cua video da xong. Video cu van xem duoc toi khi ban moi xong. */
export async function reshoot(env: Env, row: OrderRow, cam: number) {
  if (!singConfigured(env)) throw new SingError('Tính năng đang bảo trì, bạn thử lại sau nhé.', 503);
  if (!Number.isInteger(cam) || cam < 0 || cam > 2) throw new SingError('Góc máy không hợp lệ.');
  const now = readState(row);
  if (now.file && now.shoot?.points && !shooting(now)) {
    await checkMoney(env, row.id, moneyLeft({...now.shoot, cams: now.shoot.cams.map((c, i) => (angleOf(i) === cam ? {tries: 0} : c))}));
  }
  await mutate(env, row.id, s => {
    const p = s.shoot;
    if (s.deleted || !s.file || !p?.points || shooting(s)) throw new SingError('Chưa quay lại được lúc này.', 409);
    // Lan quay lai bi loi thi thu tiep khong tinh luot
    if (p.stage !== 'failed') {
      if (s.reshoots >= SING_RESHOOTS) throw new SingError('Bạn đã dùng hết lượt quay lại.', 409);
      s.reshoots++;
    }
    if (s.submits >= submitsMax(p)) throw new SingError('Đã thử quay quá nhiều lần. Bạn liên hệ Solsong để được hỗ trợ nhé.', 409);
    s.shoot = {...p, stage: 'timing', jobId: rid(20), startedAt: Date.now(), refs: undefined, callId: undefined, joinTries: 0, sent: undefined, sendTries: undefined, saved: undefined, error: undefined, failedAt: undefined, review: undefined, doneAt: undefined,
      cams: p.cams.map((c, i) => ({tries: 0, clip: angleOf(i) === cam ? undefined : c.clip}))};
  });
}

export async function deleteSing(env: Env, row: OrderRow) {
  await mutate(env, row.id, s => {
    const used = !!s.file || s.submits > 0;
    Object.assign(s, {gen: s.gen + 1, photo: undefined, look: undefined, presents: undefined, consentAt: undefined, sheet: undefined, shoot: undefined, file: undefined, onShare: false, deleted: used || undefined});
  });
  for (const p of ['singphoto', 'singsheet', 'singclip', 'singmp4']) {
    let cursor: string | undefined;
    do {
      const r = await env.BLOBS.list({prefix: `${p}/${row.id}/`, cursor});
      await Promise.all(r.keys.map(k => env.BLOBS.delete(k.name)));
      cursor = r.list_complete ? undefined : r.cursor;
    } while (cursor);
  }
}

// ── Day viec ──────────────────────────────────────────────────────────────────────────────────────

async function modal(env: Env, path: string, init: RequestInit = {}) {
  return fetch(`${env.LIPSYNC_URL!.replace(/\/+$/, '')}${path}`, {
    ...init, headers: {...(init.headers ?? {}), Authorization: `Bearer ${env.SVC_TOKEN}`}, signal: AbortSignal.timeout(MODAL_TIMEOUT_MS),
  });
}
const postJson = (body: unknown): RequestInit => ({method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
async function put(env: Env, job: string, name: string, body: ArrayBuffer) {
  const r = await modal(env, `/job/${job}/file/${name}`, {method: 'PUT', body});
  if (!r.ok) throw new Error(`Tải ${name} lên máy dựng lỗi ${r.status}`);
}

export async function advanceSing(env: Env, id: string) {
  const now = Date.now();
  const lock = await env.DB.prepare(`UPDATE orders SET sing_busy = ? WHERE id = ? AND sing_video LIKE '%"active":true%' AND (sing_busy IS NULL OR sing_busy < ?)`).bind(now + LOCK_MS, id, now).run();
  if (lock.meta.changes !== 1) return;
  try {
    const row = await getRow(env, id);
    if (!row) return;
    const s = readState(row);
    /** Luu tien do len ban moi nhat (khach co the vua doi cai khac); khach da xoa thi dung lai. */
    const save = async () => {
      for (let i = 0; i < 4; i++) {
        const fresh = await getRow(env, id);
        if (!fresh) throw new Gone();
        const cur = readState(fresh);
        if (cur.gen !== s.gen) throw new Gone();
        Object.assign(cur, {shoot: s.shoot, file: s.file, submits: s.submits, cost: s.cost, emailed: s.emailed});
        if (await swap(env, fresh, cur)) return;
      }
      throw new Error('Không lưu được tiến độ');
    };
    try {
      if (shooting(s)) await stepShoot(env, row, s, s.shoot!, save);
      await save();
      if (s.shoot?.stage === 'ready' && !s.emailed) {
        s.emailed = true;
        await save();
        await sendVideoReady(env, row, {
          kicker: 'VIDEO BẠN HÁT', name: 'Video bạn hát', subject: `🎤 Video hát "${row.title ?? 'Bài hát của bạn'}" đã xong`,
          body: 'Người trong ảnh đã hát bài này trong phòng thu, ba góc máy, đúng nhạc gốc. Mở trang bài hát để xem, tải MP4 và chọn có hiện cho người nhận hay không.',
        }).catch(() => {});
      }
    } catch (e) {
      if (!(e instanceof Gone)) throw e;
      // Khach xoa giua luc dang luu file: xoa not phan vua ghi
      if (s.shoot) for (const k of (await env.BLOBS.list({prefix: `singclip/${id}/`})).keys) await env.BLOBS.delete(k.name);
      if (s.shoot) for (const k of (await env.BLOBS.list({prefix: `singmp4/${id}/`})).keys) await env.BLOBS.delete(k.name);
    }
  } finally {
    await env.DB.prepare('UPDATE orders SET sing_busy = NULL WHERE id = ?').bind(id).run();
  }
}
class Gone extends Error {}

type Save = () => Promise<void>;
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

async function stepShoot(env: Env, row: OrderRow, s: State, v: Shoot, save: Save) {
  const t0 = Date.now();
  try {
    if (v.stage === 'timing') {
      if (!v.points) {
        const measured = await env.BLOBS.get(`timing/${row.id}/${v.take}`, 'text');
        if (!measured && canSync(env)) {
          const sync = await syncResult(env, row.id, v.take);
          if ((!sync || sync.state === 'running') && Date.now() - v.startedAt < TIMING_WAIT_MS) return;
        }
        const {lines} = await songTiming(env, row.id, v.take, v.dur, lyricsOf(row, v.take), () => {});
        v.points = [v.start, ...planCuts(lines, v.start, v.end), v.end];
        v.model = 'h3';
        v.res = H3_RES;
        v.cams = v.points.slice(1).map(() => ({tries: 0}));
      }
      v.stage = 'prep';
      await save();
    }
    if (v.stage === 'prep') {
      await put(env, v.jobId, 'song.mp3', (await env.BLOBS.get(`audio/${row.id}/${v.take}`, 'arrayBuffer')) ?? fail('Không có file nhạc'));
      const r = await modal(env, `/job/${v.jobId}/cut`, postJson({points: v.points}));
      if (!r.ok) throw new Error(`Cắt nhạc lỗi ${r.status}`);
      v.secs = ((await r.json()) as {secs: number[]}).secs;
      v.stage = 'shoot';
      await save();
    }
    if (v.stage === 'shoot') await stepCams(env, row, s, v, save, t0);
    if (v.stage === 'join') await stepJoin(env, row, v, save, t0);
    if (v.stage === 'save') await stepSave(env, row, s, v, save, t0);
  } catch (e) {
    if (e instanceof Gone) throw e;
    v.error = msg(e);
    v.stage = 'failed';
    v.failedAt = Date.now();
    if (isBalanceError(e)) await markShort(env, moneyLeft(v)).catch(() => {});
  }
  if (shooting(s) && Date.now() - v.startedAt > SHOOT_TIMEOUT_MS) {
    v.stage = 'failed';
    v.failedAt = Date.now();
    v.error ??= 'Quá thời gian';
  }
}

async function personRef(env: Env, row: OrderRow, v: Shoot) {
  const {value, metadata} = await env.BLOBS.getWithMetadata<{contentType?: string}>(v.photo ? key.photo(row.id, v.photo) : key.sheet(row.id, v.sheet!), 'arrayBuffer');
  const type = metadata?.contentType ?? 'image/jpeg';
  return uploadMedia(env.RUNNINGHUB_API_KEY, value ?? fail('Thiếu ảnh người hát'), type, `person.${type.split('/')[1]}`);
}

async function stepCams(env: Env, row: OrderRow, s: State, v: Shoot, save: Save, t0: number) {
  const api = env.RUNNINGHUB_API_KEY;
  for (const [i, c] of v.cams.entries()) {
    // Clip 2K nang: sau SEND_BUDGET_MS khong bat dau tai them clip nao
    if (c.clip || Date.now() - t0 > (c.task ? SEND_BUDGET_MS : STEP_BUDGET_MS)) continue;
    if (c.task) {
      const res = await queryTask(api, c.task);
      await keepRaw(env.BLOBS, res);
      if (isSuccess(res.status)) {
        const o = outputsOf(res, 'video')[0] ?? fail('Không có video kết quả');
        const r = await fetch(o.url);
        if (!r.ok) continue; // lan sau tai lai
        const bytes = await r.arrayBuffer();
        const clip: Clip = {id: rid(16), parts: Math.ceil(bytes.byteLength / PART), size: bytes.byteLength, task: c.task, cost: costOf(res), from: c.at, to: Date.now()};
        for (let k = 0; k < clip.parts; k++) await env.BLOBS.put(key.clip(row.id, clip.id, k), bytes.slice(k * PART, (k + 1) * PART));
        s.cost += clip.cost!;
        Object.assign(c, {clip, task: undefined, error: undefined});
        await save();
        await logSpend(env, 'runninghub', 'sing', clip.cost!, undefined, clip.to! - (c.at ?? clip.to!));
      } else if (isFailure(res.status)) {
        c.task = undefined;
        c.error = (res.errorMessage ?? res.status).slice(0, 300);
        await logFail(env, 'runninghub', 'sing', new Error(c.error), Date.now() - (c.at ?? Date.now()));
      }
    }
    if (c.clip || c.task) continue;
    if (c.tries >= CAM_TRIES || s.submits >= submitsMax(v)) {
      // Cho cac goc dang chay xong roi moi bao loi, de khong mat hinh da quay
      if (v.cams.some(x => x.task)) continue;
      throw new Error(`Đoạn ${i + 1} quay lỗi: ${c.error ?? ''}`);
    }
    try {
      v.refs ??= await Promise.all([
        personRef(env, row, v),
        env.ASSETS.fetch(new Request(`https://assets.local/studio/${v.studio}.jpg`)).then(async r => uploadMedia(api, r.ok ? await r.arrayBuffer() : fail('Thiếu ảnh phòng thu'), 'image/jpeg', 'studio.jpg')),
      ]);
      const wav = await modal(env, `/job/${v.jobId}/file/a${i}.wav`);
      if (!wav.ok) throw new Error(`Lấy đoạn nhạc lỗi ${wav.status}`);
      const audio = await uploadMedia(api, await wav.arrayBuffer(), 'audio/wav', `a${i}.wav`);
      c.tries++;
      s.submits++;
      const prompt = promptOf(v, i);
      const o = {prompt, images: v.refs, audio, seconds: v.secs![i]};
      c.task = await (v.model === 'h3' ? submitHailuoH3(api, {...o, resolution: h3Res(v)}) : submitHappyWan(api, o));
      c.at = Date.now();
      await env.BLOBS.put(key.prompt(row.id, c.task), prompt).catch(() => {});
    } catch (e) {
      if (isBusyError(e)) {
        c.tries--;
        s.submits--;
        c.error = msg(e);
        return void (await save());
      }
      await logFail(env, 'runninghub', 'sing', e);
      if (isBalanceError(e)) {
        // Vi het tien: lan gui nay khong tinh. Con goc dang quay thi cho no xong da, khong bo phi hinh da tra tien
        c.tries--;
        s.submits--;
        if (!v.cams.some(x => x.task)) throw e;
      }
      c.error = msg(e);
      if (e instanceof RhError && !e.transient && !isBalanceError(e)) c.tries = CAM_TRIES;
    }
    await save();
  }
  if (v.cams.every(c => c.clip)) {
    v.stage = 'join';
    await save();
  }
}

async function stepJoin(env: Env, row: OrderRow, v: Shoot, save: Save, t0: number) {
  if (!v.callId) {
    for (const [i, c] of v.cams.entries()) {
      for (let k = 0; k < c.clip!.parts; k++) {
        const name = `c${i}.${k}`;
        if (v.sent?.includes(name)) continue;
        if (Date.now() - t0 > SEND_BUDGET_MS) return;
        const part = (await env.BLOBS.get(key.clip(row.id, c.clip!.id, k), 'arrayBuffer')) ?? fail('Thiếu clip');
        try {
          await put(env, v.jobId, name, part);
        } catch (e) {
          // May ghep chap chon: luot sau gui lai phan nay, khong bo ca video da quay
          v.sendTries = (v.sendTries ?? 0) + 1;
          if (v.sendTries >= SEND_TRIES) throw e;
          return void (await save());
        }
        // Ghi lai tung phan da gui: bi ngat giua chung thi khong gui lai tu dau
        v.sent = [...(v.sent ?? []), name];
        await save();
      }
    }
    const r = await modal(env, `/job/${v.jobId}/join`, postJson({points: v.points, dur: v.dur, logo: 2}));
    if (!r.ok) throw new Error(`Gửi ghép lỗi ${r.status}`);
    v.callId = ((await r.json()) as {callId: string}).callId;
    return void (await save());
  }
  if (Date.now() - t0 > STEP_BUDGET_MS) return;
  const r = await modal(env, `/job/${v.jobId}/result?call=${encodeURIComponent(v.callId)}`);
  if (r.status === 202) return;
  const d = (await r.json().catch(() => ({}))) as {size?: number; height?: number; parts?: number; sync?: SyncWindow[][] | null; error?: string};
  if (r.ok && d.size && d.parts) {
    Object.assign(v, {stage: 'save', size: d.size, height: d.height, parts: d.parts, saved: 0});
    for (const [i, c] of v.cams.entries()) if (c.clip && d.sync?.[i]) c.clip.sync = d.sync[i];
  }
  else if (v.joinTries++ < 1) Object.assign(v, {callId: undefined, sent: undefined});
  else throw new Error(`Ghép lỗi: ${String(d.error ?? r.status).slice(0, 250)}`);
}

async function stepSave(env: Env, row: OrderRow, s: State, v: Shoot, save: Save, t0: number) {
  while ((v.saved ?? 0) < v.parts!) {
    if (Date.now() - t0 > STEP_BUDGET_MS) return;
    const i = v.saved ?? 0;
    const r = await modal(env, `/job/${v.jobId}/out/${i}`);
    if (!r.ok) throw new Error(`Chép video lỗi ${r.status}`);
    await env.BLOBS.put(key.mp4(row.id, v.jobId, i), await r.arrayBuffer());
    v.saved = i + 1;
    await save();
  }
  const bad = v.cams.flatMap((c, i) => (suspect(c.clip?.sync) && !c.clip?.passed ? [i] : []));
  if (bad.length) {
    Object.assign(v, {stage: 'review', review: {at: Date.now(), cams: bad}});
    await save();
    await modal(env, `/job/${v.jobId}`, {method: 'DELETE'}).catch(() => {});
    return;
  }
  const old = s.file;
  s.file = {jobId: v.jobId, size: v.size!, height: v.height, parts: v.parts!, dur: v.end - v.start, start: v.start, end: v.end};
  v.stage = 'ready';
  v.doneAt = Date.now();
  v.error = undefined;
  await save();
  if (old && old.jobId !== v.jobId) for (let i = 0; i < old.parts; i++) await env.BLOBS.delete(key.mp4(row.id, old.jobId, i));
  await modal(env, `/job/${v.jobId}`, {method: 'DELETE'}).catch(() => {});
}

const withoutHeld = (v: Shoot): Cam[] => v.cams.map((c, i) => (v.review?.cams.includes(i) ? {tries: 0} : c));
/** Uoc tinh tien quay lai cac clip dang bi nghi. */
export const reshootUsd = (v: Shoot) => moneyLeft({...v, cams: withoutHeld(v)});
/** Khong ai duyet trong chung nay thi giao luon: khach da tra tien, khong de cho vo han. */
export const REVIEW_MAX_MS = 24 * 3600_000;

/** Nhan vien quyet dinh video dang cho duyet: giao cho khach, hoac quay lai cac clip may nghi lech (ton tien model). */
export async function decideReview(env: Env, id: string, how: 'ok' | 'reshoot') {
  if (how === 'reshoot') {
    const row = await getRow(env, id);
    const v = row && readState(row).shoot;
    if (v?.stage === 'review') await checkMoney(env, id, moneyLeft({...v, cams: withoutHeld(v)}));
  }
  let old: {job: string; parts: number} | null = null;
  await mutate(env, id, s => {
    const v = s.shoot;
    if (v?.stage !== 'review' || !v.review) throw new SingError('Video này không còn chờ duyệt.', 409);
    if (how === 'ok') {
      for (const i of v.review.cams) v.cams[i].clip!.passed = true;
      v.review = undefined;
      v.stage = 'save';
      return;
    }
    if (s.submits + v.review.cams.length > submitsMax(v)) throw new SingError('Video này đã quay quá nhiều lần, không quay lại được nữa.', 409);
    const bad = v.review.cams;
    old = {job: v.jobId, parts: v.parts!};
    s.shoot = {...v, stage: 'timing', jobId: rid(20), startedAt: Date.now(), refs: undefined, callId: undefined, joinTries: 0, sent: undefined, sendTries: undefined, saved: undefined, review: undefined,
      cams: v.cams.map((c, i) => ({tries: 0, clip: bad.includes(i) ? undefined : c.clip}))};
  });
  const o = old as {job: string; parts: number} | null;
  if (o) for (let i = 0; i < o.parts; i++) await env.BLOBS.delete(key.mp4(id, o.job, i));
}
/** Video dang cho duyet, de nhan vien xem truoc khi quyet dinh. */
export async function reviewVideo(env: Env, row: OrderRow, range: string | undefined) {
  const v = readState(row).shoot;
  return v?.stage === 'review' ? partsResponse(env, i => key.mp4(row.id, v.jobId, i), {size: v.size!, parts: v.parts!}, `${row.id}.mp4`, range, false) : null;
}

/** Cron: day cac don dang ve hoac dang quay (khach da dong tab). */
export async function sweepSing(env: Env) {
  if (!singConfigured(env)) return;
  const held = await env.DB.prepare(`SELECT id, sing_video FROM orders WHERE sing_video LIKE '%"stage":"review"%' LIMIT 50`).all<Pick<OrderRow, 'id' | 'sing_video'>>();
  for (const r of held.results) if (Date.now() - (readState(r).shoot?.review?.at ?? Date.now()) > REVIEW_MAX_MS) await decideReview(env, r.id, 'ok').catch(() => {});
  const {results} = await env.DB.prepare(`SELECT id FROM orders WHERE sing_video LIKE '%"active":true%' AND (sing_busy IS NULL OR sing_busy < ?) ORDER BY updated_at LIMIT 4`)
    .bind(Date.now())
    .all<{id: string}>();
  await Promise.all(results.map(r => advanceSing(env, r.id).catch(() => {})));
}

// ── Xem, tai ──────────────────────────────────────────────────────────────────────────────────────

export async function singView(row: OrderRow, sign: Signer): Promise<SingView> {
  const s = readState(row);
  const v = s.shoot;
  const video = s.file ? await sign(`/api/sing/${row.id}/video`, `singmp4/${row.id}/${s.file.jobId}`) : null;
  return {
    photoUrl: s.photo ? await sign(`/api/sing/${row.id}/photo`, key.photo(row.id, s.photo)) : null,
    confirmed: !!s.photo && !!s.consentAt,
    clash: voiceClash(row, s),
    studio: v?.studio ?? s.studio ?? occasionOf(row),
    range: v ? {start: v.start, end: v.end} : null,
    shoot: v ? {
      stage: v.stage === 'review' ? 'save' : v.stage, checking: v.stage === 'review', startedAt: v.startedAt, cams: CAMERAS.map((_, a) => {
        const own = v.cams.filter((_, i) => angleOf(i) === a);
        return own.length && own.every(c => c.clip) ? 'done' : own.some(c => c.clip || c.task) ? 'run' : 'wait';
      }),
      shot: v.cams.length ? v.cams.filter(c => c.clip).length / v.cams.length : 0,
      retrying: v.stage === 'shoot' && v.cams.some(c => c.tries > 1 || (!!c.error && !c.clip)),
      error: v.stage !== 'failed' ? null : outOfMoney(v) ? RESTING : 'Chưa quay được video lần này. Bấm thử lại, bạn không mất thêm tiền.',
    } : null,
    video: s.file && video ? {url: video, downloadUrl: `${video}&dl=1`, dur: s.file.dur, size: s.file.size, height: s.file.height ?? 720} : null,
    reshootsLeft: Math.max(0, SING_RESHOOTS - s.reshoots),
    onShare: s.onShare,
    deleted: !!s.deleted,
  };
}

/** Khoa ky ten cua file dang hien (anh, video); null neu chua co. */
export function singMediaKey(row: OrderRow, kind: string): string | null {
  const s = readState(row);
  if (kind === 'photo') return s.photo ? key.photo(row.id, s.photo) : null;
  return kind === 'video' && s.file ? `singmp4/${row.id}/${s.file.jobId}` : null;
}
export async function singMedia(env: Env, row: OrderRow, kind: string, k: string, range: string | undefined, download: boolean) {
  if (kind === 'video') {
    const f = readState(row).file!;
    return partsResponse(env, i => `${k}/${i}`, f, videoName(row.title, 'video hát', f.jobId), range, download);
  }
  const {value, metadata} = await env.BLOBS.getWithMetadata<{contentType?: string}>(k, 'arrayBuffer');
  return value && new Response(value, {headers: {'Content-Type': metadata?.contentType ?? 'image/jpeg', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff'}});
}

/** Doan hat dang cho nguoi nhan xem, null neu chu bai chua bat. */
export function sharedSing(row: OrderRow): {start: number; end: number} | null {
  const s = readState(row);
  return s.onShare && s.file ? {start: s.file.start, end: s.file.end} : null;
}
