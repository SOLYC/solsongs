// API trang "Xuong video" (/xuong-video): clip goc tung goc quay, prompt, anh va nhac da gui, do lech tieng. CHI XEM, khong doi du lieu.
//
// Day la cho DUY NHAT tra prompt quay ra ngoai worker, kem anh mat khach. Nen khong dung dang nhap quan tri (v1 dang gia lap):
// vao bang link bi mat /xuong-video#k=<ma> (ma o KV `lab/key`, doi ma la link cu het tac dung),
// hoac dang nhap Solsong bang email nam trong KV `lab/emails` (moi email 1 dong). Khong co ca hai thi khong ai vao duoc.
import {Hono, type Context} from 'hono';
import {getCookie, setCookie} from 'hono/cookie';
import {verdict, type LabCam, type LabItem, type LabVideo} from '../shared/singLab';
import {angleOf, CAMERAS} from '../shared/singVideo';
import {normEmail, SESSION_COOKIE, sessionUser, sha256} from './auth';
import {getRow, type Env, type OrderRow} from './pipeline';
import {key, h3Res, promptOf, readState, type State} from './singVideo';
import {PART, partsResponse} from './slideshow';

const EMAILS = 'lab/emails';
const KEY = 'lab/key';
const KEY_COOKIE = 'ss_lab';
const KEY_MIN = 24;
type Ctx = Context<{Bindings: Env}>;
export const lab = new Hono<{Bindings: Env}>();

/** So hash de thoi gian so khong lo ma. Ma ngan hon 24 ky tu coi nhu chua dat. */
async function keyOk(env: Env, k: unknown) {
  if (typeof k !== 'string' || k.length < KEY_MIN || k.length > 100) return false;
  const want = (await env.BLOBS.get(KEY, 'text'))?.trim();
  return !!want && want.length >= KEY_MIN && (await sha256(k)) === (await sha256(want));
}

async function viewer(c: Ctx) {
  if (await keyOk(c.env, getCookie(c, KEY_COOKIE))) return {email: '', name: '', allowed: true, link: true};
  const u = await sessionUser(c.env, getCookie(c, SESSION_COOKIE));
  if (!u || u.deleteAt) return null;
  const list = (await c.env.BLOBS.get(EMAILS, 'text')) ?? '';
  return {email: u.email, name: u.name, allowed: list.split(/[\s,;]+/).filter(Boolean).map(normEmail).includes(normEmail(u.email)), link: false};
}

lab.get('/me', async c => {
  c.header('Cache-Control', 'no-store');
  return c.json({user: await viewer(c)});
});

/** Mo link bi mat: doi ma trong link lay cookie, de anh va video khong phai mang ma tren URL. */
lab.post('/enter', async c => {
  const k = ((await c.req.json().catch(() => ({}))) as {key?: unknown}).key;
  c.header('Cache-Control', 'no-store');
  if (!(await keyOk(c.env, k))) return c.json({error: 'Link này không đúng hoặc đã được đổi. Xin lại link mới nhé.'}, 403);
  setCookie(c, KEY_COOKIE, k as string, {path: '/api/lab', httpOnly: true, secure: true, sameSite: 'Lax', maxAge: 30 * 24 * 3600});
  return c.json({ok: true});
});

lab.use('*', async (c, next) => {
  const u = await viewer(c);
  if (!u) return c.json({error: 'Bạn cần đăng nhập.'}, 401);
  if (!u.allowed) return c.json({error: 'Email này chưa được cấp quyền xem trang này.'}, 403);
  await next();
  if (!c.res.headers.has('Cache-Control')) c.res.headers.set('Cache-Control', 'no-store');
});

type Row = Pick<OrderRow, 'id' | 'title' | 'sing_video'>;

function item(row: Row, s: State): LabItem | null {
  const v = s.shoot;
  if (!v) return null;
  const done = v.cams.filter(c => c.clip).length;
  const all = v.cams.map(c => verdict(c.clip?.sync));
  const off = all.filter(x => x.tone === 'bad' || x.tone === 'warn').length;
  const [tone, badge]: [LabItem['tone'], string] = v.stage === 'failed' ? ['bad', 'Quay lỗi']
    : v.stage === 'review' ? ['warn', 'Chờ duyệt']
    : v.stage === 'shoot' ? ['info', `Quay ${done}/${v.cams.length || '…'}`]
      : v.stage !== 'ready' ? ['info', v.stage === 'timing' || v.stage === 'prep' ? 'Chuẩn bị' : 'Đang ghép']
        : off ? [all.some(x => x.tone === 'bad') ? 'bad' : 'warn', `${off} clip lệch`]
          : all.every(x => x.tone === 'ok') ? ['ok', 'Khớp'] : ['none', 'Chưa đo'];
  return {id: row.id, title: row.title ?? 'Chưa có tên', startedAt: v.startedAt, stage: v.stage, dur: v.end - v.start, done, tone, badge};
}

lab.get('/videos', async c => {
  const {results} = await c.env.DB.prepare(`SELECT id, title, sing_video FROM orders WHERE stage != 'deleted' AND sing_video LIKE '%"shoot":{%' ORDER BY updated_at DESC LIMIT 60`).all<Row>();
  const items = results.flatMap(r => item(r, readState(r)) ?? []);
  return c.json({items: items.sort((a, b) => b.startedAt - a.startedAt)});
});

lab.get('/videos/:id', async c => {
  const row = await getRow(c.env, c.req.param('id'));
  const s = row && readState(row);
  const base = row && s && item(row, s);
  if (!row || !base) return c.json({error: 'Không tìm thấy video này.'}, 404);
  const v = s.shoot!;
  const media = `/api/lab/media/${row.id}`;
  const cams = await Promise.all(v.cams.map(async (x, i): Promise<LabCam> => {
    const task = x.clip?.task ?? x.task ?? null;
    const sent = task ? await c.env.BLOBS.get(key.prompt(row.id, task), 'text') : null;
    return {
      name: CAMERAS[angleOf(i)], state: x.clip ? 'done' : x.task ? 'run' : 'wait', start: v.points?.[i] ?? null, end: v.points?.[i + 1] ?? null, secs: v.secs?.[i] ?? null, tries: x.tries,
      runSince: x.task ? x.at ?? null : null, tookMs: x.clip?.from && x.clip.to ? x.clip.to - x.clip.from : null, cost: x.clip?.cost ?? null, task, error: x.clip ? null : x.error ?? null,
      clip: x.clip ? `${media}/clip${i}?v=${x.clip.id}` : null, sync: x.clip?.sync ?? [],
      prompt: sent ?? promptOf(v, i), promptExact: !!sent,
    };
  }));
  const out: LabVideo = {
    ...base, studio: v.studio, start: v.start, end: v.end, cost: s.cost, error: v.error ?? null, look: v.look ?? null,
    photo: v.photo || v.sheet ? `${media}/photo?v=${v.photo ?? v.sheet}` : null, studioImg: `/studio/${v.studio}.jpg`, song: `${media}/song?v=${v.take}`,
    final: s.file ? `${media}/final?v=${s.file.jobId}` : null, cams,
    ...(v.model === 'h3' ? {model: 'minimax/hailuo-h3/multimodal-to-video', format: `${h3Res(v)} · 16:9 · 24 hình/giây`} : {model: 'alibaba/happywan-standard/reference-to-video', format: '720p · 16:9 · 24 hình/giây'}),
  };
  return c.json(out);
});

lab.get('/media/:id/:kind{photo|song|final|clip[0-9][0-9]?}', async c => {
  const {id, kind} = c.req.param();
  const row = await getRow(c.env, id);
  const s = row && readState(row);
  const v = s?.shoot;
  if (!row || !v) return c.notFound();
  const name = `${(row.title ?? 'Solsong').replace(/[\\/:*?"<>|]+/g, ' ').trim()} - ${id}`;
  const dl = c.req.query('dl') === '1';
  if (kind === 'final') {
    return s.file ? partsResponse(c.env, i => key.mp4(id, s.file!.jobId, i), s.file, `${name} - da ghep.mp4`, c.req.header('Range'), dl) : c.notFound();
  }
  if (kind.startsWith('clip')) {
    const n = Number(kind.slice(4));
    const clip = v.cams[n]?.clip;
    if (!clip) return c.notFound();
    // Clip cu khong ghi kich thuoc: tinh tu phan cuoi
    const last = clip.size ? 0 : (await c.env.BLOBS.get(key.clip(id, clip.id, clip.parts - 1), 'arrayBuffer'))?.byteLength;
    if (last === undefined) return c.notFound();
    return partsResponse(c.env, i => key.clip(id, clip.id, i), {size: clip.size ?? (clip.parts - 1) * PART + last, parts: clip.parts}, `${name} - doan ${n + 1}.mp4`, c.req.header('Range'), dl);
  }
  const k = kind === 'song' ? `audio/${id}/${v.take}` : v.photo ? key.photo(id, v.photo) : v.sheet ? key.sheet(id, v.sheet) : null;
  if (!k) return c.notFound();
  const {value, metadata} = await c.env.BLOBS.getWithMetadata<{contentType?: string}>(k, 'arrayBuffer');
  return value ? new Response(value, {headers: {'Content-Type': kind === 'song' ? 'audio/mpeg' : metadata?.contentType ?? 'image/jpeg', 'Cache-Control': 'private, max-age=600', 'X-Content-Type-Options': 'nosniff'}}) : c.notFound();
});
