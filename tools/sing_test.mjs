// Kiem tra "Video ban hat" tron luong trong Miniflare: mua, anh, nhan vat, quay, ghep, chia se, xoa.
// RunningHub va Modal la ban gia (outboundService), khong goi ra ngoai, khong ton tien.
//   node tools/sing_test.mjs
import {workerModules} from './worker_modules.mjs';
import {execSync} from 'node:child_process';
import {readdirSync, readFileSync} from 'node:fs';
import {convertV4MiniflareOptions, Miniflare, Response as R} from 'miniflare';

const OUT = '.wrangler/sing-test';
execSync(`npx wrangler deploy --dry-run --outdir ${OUT}`, {stdio: 'pipe'});
let pass = 0;
const bad = [];
const ok = (name, cond, extra = '') => (cond ? pass++ : bad.push(`${name} ${extra}`));

// ── Dich vu gia ──
const PART = 16 * 1024 * 1024;
let MP4 = PART + 1000; // lon hon 1 phan de thu Range; cac kich ban sau dung file nho cho nhanh
let face = {faces: 1, real: true, mouth: true, large: true, clear: true, look: 'AO_XANH\nco tru $& "x"'};
let camFails = 0; // so lan quay hong sap toi
let hold = false; // giu cac task video o RUNNING
let n = 0;
const tasks = new Map();
const submits = [];
let usd = 999; // so du vi; null = khong hoi duoc
let wallet = Infinity; // so goc con du tien gui
const joins = [];
const SYNC = [[[2600, 0.61], [900, 0.23], [-40, 0.3]], [[0, 0.98], [0, 0.99], null], [[0, 0.98], [-120, 0.97], [-80, 0.76]]];
let sync = SYNC;
let busy = 0; // so lan gui bi bao het cho xep hang
/** Clip gui sang may ghep; badPut: ten file -> 'loi' (1 lan) hoac so ms cham (1 lan). */
const puts = [];
const badPut = new Map();
const outside = [];
async function outboundService(req) {
  const u = new URL(req.url);
  if (u.host === 'www.runninghub.ai') {
    if (u.pathname.endsWith('/chat/completions')) return new R(`data: ${JSON.stringify({choices: [{delta: {content: '```json\n' + JSON.stringify(face) + '\n```'}, finish_reason: 'stop'}]})}\n\ndata: [DONE]\n\n`);
    if (u.pathname.endsWith('/media/upload/binary')) return R.json({code: 0, data: {download_url: `https://files.test/up${++n}`}});
    const b = await req.json();
    if (u.pathname.endsWith('/accountStatus')) return usd === null ? new R('x', {status: 500}) : R.json({code: 0, data: {remainMoney: String(usd)}});
    if (u.pathname.endsWith('/query')) {
      const t = tasks.get(b.taskId);
      if (t.kind === 'video' && hold) return R.json({taskId: b.taskId, status: 'RUNNING'});
      if (t.fail) return R.json({taskId: b.taskId, status: 'FAILED', errorMessage: 'BIMAT_LOI'});
      return R.json({taskId: b.taskId, status: 'SUCCESS', results: [{url: `https://files.test/${b.taskId}.${t.kind === 'video' ? 'mp4' : 'jpg'}`, outputType: t.kind === 'video' ? 'mp4' : 'jpg'}], usage: {thirdPartyConsumeMoney: '1'}});
    }
    const kind = /happywan|hailuo-h3/.test(u.pathname) ? 'video' : 'image';
    if (kind === 'video' && busy > 0) {
      busy--;
      return R.json({errorCode: '421', errorMessage: 'API queue limit reached'});
    }
    if (kind === 'video' && wallet <= 0) return R.json({errorCode: '1', errorMessage: 'Your balance is insufficient. Please top up your account.'});
    if (kind === 'video') wallet--;
    const id = `t${++n}`;
    tasks.set(id, {kind, fail: kind === 'video' && camFails > 0});
    if (kind === 'video') {
      submits.push({...b, h3: u.pathname.includes('minimax/hailuo-h3/multimodal-to-video')});
      if (camFails) camFails--;
    }
    return R.json({taskId: id});
  }
  if (u.host === 'files.test') return new R(new Uint8Array(5000));
  if (u.host === 'lipsync.test') {
    if (req.headers.get('Authorization') !== 'Bearer svc') return new R('no', {status: 401});
    if (req.method === 'PUT') {
      const name = u.pathname.split('/').pop();
      const bad = badPut.get(name);
      badPut.delete(name);
      if (/^c\d/.test(name)) puts.push(name);
      if (bad === 'loi') return new R('x', {status: 500});
      if (bad) await new Promise(res => setTimeout(res, bad));
      return R.json({ok: true});
    }
    if (req.method === 'DELETE') return R.json({ok: true});
    if (u.pathname.endsWith('/cut')) {
      const {points: p} = await req.json();
      return R.json({secs: p.slice(1).map((x, i) => Math.ceil(x - p[i]))});
    }
    if (u.pathname.endsWith('/join')) {
      joins.push(await req.json());
      return R.json({callId: 'c1'});
    }
    if (u.pathname.endsWith('/result')) return R.json({status: 'done', size: MP4, height: submits.at(-1).resolution === '2K' ? 1440 : 720, parts: Math.ceil(MP4 / PART), sync: sync && joins.at(-1).points.slice(1).map((_, i) => sync[i % 3])});
    if (u.pathname.includes('/out/')) return new R(new Uint8Array(u.pathname.endsWith('/0') ? Math.min(MP4, PART) : 1000));
    return new R(new Uint8Array(2000));
  }
  outside.push(req.url);
  return new R('blocked', {status: 599});
}

const mf = new Miniflare(convertV4MiniflareOptions({
  modules: workerModules(OUT), compatibilityDate: '2026-11-01', port: 0, d1Databases: {DB: 'sing-test'}, kvNamespaces: ['BLOBS'],
  serviceBindings: {ASSETS: () => new R(new Uint8Array(3000))},
  bindings: {
    VIDEO_ENABLED: 'true', APP_ENV: 'staging', APP_BASE_URL: 'https://v1.test', PAYMENT_PROVIDER: 'vnpay', PAYMENT_ENABLED: 'true', PAYMENT_MOCK_ENABLED: 'true', VNPAY_ENV: 'test', VNPAY_TMN_CODE: 'FAKE',
    RUNNINGHUB_API_KEY: 'k', LIPSYNC_URL: 'https://lipsync.test', SVC_TOKEN: 'svc',
  },
  outboundService,
}));
const db = await mf.getD1Database('DB');
const kv = await mf.getKVNamespace('BLOBS');
const statements = sql => `${sql.replace(/--.*$/gm, '')};`.match(/\s*CREATE TRIGGER[\s\S]*?END;|[^;]+;/g)?.map(s => s.trim()).filter(s => !/^;*$/.test(s)) ?? [];
for (const f of readdirSync('migrations').sort()) for (const s of statements(readFileSync(`migrations/${f}`, 'utf8'))) await db.prepare(s).run();

const LINES = Array.from({length: 40}, (_, i) => ({section: 'a', text: 'x', start: 12 + i * 4, end: 15 + i * 4, words: []}));
const t0 = Date.now();
const add = async id => {
  const o = {id, created_at: Date.now(), updated_at: Date.now(), stage: 'ready', writer: 'sol', answers: JSON.stringify({occ: 'tet'}), brief: JSON.stringify({name: 'Lan', sender: 'Mai', dedication: ''}),
    lyrics: '{"title":"T","sections":[]}', title: 'Bài Tết', takes: '[{"audioUrl":"/a","coverUrl":null},{"audioUrl":"/b","coverUrl":null}]', owner_token: `tok${id}`, email_status: 'skipped'};
  await db.prepare(`INSERT INTO orders (${Object.keys(o).join(',')}) VALUES (${Object.keys(o).map(() => '?').join(',')})`).bind(...Object.values(o)).run();
  await kv.put(`audio/${id}/0`, new Uint8Array(1000));
  await kv.put(`timing/${id}/0`, JSON.stringify({measured: true, lines: LINES}));
};
const api = async (id, method, path, body, headers = {}) => {
  const r = await mf.dispatchFetch(`https://v1.test/api/orders/${id}/${path}`, {method, headers: {'X-Order-Token': `tok${id}`, ...(body && !(body instanceof Uint8Array) ? {'Content-Type': 'application/json'} : {}), ...headers}, body: body instanceof Uint8Array ? body : body && JSON.stringify(body)});
  const text = await r.text();
  ok('khong lo loi noi bo / prompt / khoa KV noi bo', !/BIMAT|IDENTITY|Audio 1/.test(text), text.slice(0, 200));
  return {status: r.status, ...JSON.parse(text)};
};
const get = u => mf.dispatchFetch(`https://v1.test${u}`);
const buy = (id, products) => mf.dispatchFetch('https://v1.test/api/payments/vnpay/create', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Order-Token': `tok${id}`, 'Idempotency-Key': crypto.randomUUID()}, body: JSON.stringify({orderId: id, chosen: 0, products})});
const until = async (id, cond, max = 60) => {
  let v;
  for (let i = 0; i < max; i++) {
    v = await api(id, 'GET', 'sing');
    if (cond(v)) return v;
    await new Promise(r => setTimeout(r, 60));
  }
  return v;
};
const photo = id => api(id, 'POST', 'sing/photo', new Uint8Array(9000), {'Content-Type': 'image/jpeg'});
const toShoot = async id => {
  await photo(id);
  return api(id, 'POST', 'sing/confirm', {consent: true, adult: true});
};

// ── Mua ──
await add('ord00001');
ok('chua mua thi chan', (await api('ord00001', 'GET', 'sing')).status === 403);
let r = await buy('ord00001', ['song', 'slideshow', 'sing']);
ok('mua gia lap', r.status === 200 && (await r.json()).amountVnd === 149000 + 99000 + 499000);
ok('so tien va quyen', (await db.prepare('SELECT count(*) n FROM payment_items_all').first()).n === 3 && (await db.prepare('SELECT count(*) n FROM entitlements_all').first()).n === 3);
ok('san pham moi nam o bang ext', (await db.prepare('SELECT product_id p FROM entitlements_ext').all()).results.map(x => x.p).join() === 'sing');
ok('mua lai bi chan', (await buy('ord00001', ['sing'])).status === 400);
ok('nguoi la bi chan', (await api('ord00001', 'GET', 'sing', undefined, {'X-Order-Token': 'sai'})).status === 403);

// ── Anh ──
face = {...face, faces: 2};
let v = await photo('ord00001');
ok('2 khuon mat', v.status === 422 && v.error.includes('2 khuôn mặt'));
face = {...face, faces: 1, mouth: false};
ok('che mieng', (await photo('ord00001')).status === 422);
face = {...face, mouth: true};
ok('sai dinh dang', (await api('ord00001', 'POST', 'sing/photo', new Uint8Array(10), {'Content-Type': 'text/html'})).status === 400);
ok('chua co anh thi khong xac nhan', (await api('ord00001', 'POST', 'sing/confirm', {consent: true, adult: true})).status === 400);
v = await photo('ord00001');
ok('anh dung', v.status === 200 && !!v.photoUrl && v.studio === 'tet', JSON.stringify(v));
ok('anh can chu ky', (await get(v.photoUrl)).status === 200 && (await get(v.photoUrl.split('?')[0])).status === 403);
ok('thieu dong y', (await api('ord00001', 'POST', 'sing/confirm', {consent: true})).status === 400);
ok('chua dong y thi khong quay', !v.confirmed && (await api('ord00001', 'POST', 'sing/shoot', {start: 10, dur: 180})).status === 409);

v = await api('ord00001', 'POST', 'sing/confirm', {consent: true, adult: true});
ok('dong y xong', v.confirmed === true && v.sheet === undefined);
v = await photo('ord00001');
ok('doi anh phai dong y lai', v.confirmed === false);
await api('ord00001', 'POST', 'sing/confirm', {consent: true, adult: true});
ok('khong ve gi truoc khi quay', !tasks.size);
ok('doi phong', (await api('ord00001', 'PUT', 'sing', {studio: 'ky_niem'})).studio === 'ky_niem');
ok('phong la bi bo qua', (await api('ord00001', 'PUT', 'sing', {studio: '../x'})).studio === 'ky_niem');
ok('chua co video thi khong bat chia se', (await api('ord00001', 'PUT', 'sing', {onShare: true})).onShare === false);

// ── Giong hat khac nguoi trong anh: phai chon van dung anh nay ──
{
  const brief = voice => db.prepare("UPDATE orders SET brief = ? WHERE id = 'ord00001'").bind(JSON.stringify({name: 'Lan', sender: 'Mai', dedication: '', ...(voice && {voice})})).run();
  const both = {consent: true, adult: true};
  await brief('female');
  face = {...face, presents: 'male'};
  let x = await photo('ord00001');
  ok('giong nu, anh nam: canh bao', x.clash?.song === 'female' && x.clash?.photo === 'male' && !x.confirmed, JSON.stringify(x));
  ok('chua chon thi khong xac nhan', (await api('ord00001', 'POST', 'sing/confirm', both)).status === 409 && !(await api('ord00001', 'GET', 'sing')).confirmed);
  ok('van dung anh nay', (await api('ord00001', 'POST', 'sing/confirm', {...both, keepPhoto: true})).confirmed === true);
  face = {...face, presents: 'female'};
  ok('doi anh khop thi het canh bao', (await photo('ord00001')).clash === null && (await api('ord00001', 'POST', 'sing/confirm', both)).confirmed === true);
  for (const [voice, presents] of [['duet', 'male'], ['female', 'unsure'], ['male', undefined], [undefined, 'male']]) {
    await brief(voice);
    face = {...face, presents};
    ok(`khong canh bao: ${voice} ${presents}`, (await photo('ord00001')).clash === null && (await api('ord00001', 'POST', 'sing/confirm', both)).confirmed === true);
  }
}

// ── Quay: bam dup, 1 goc hong 1 lan roi tu quay lai ──
camFails = 1;
const two = await Promise.all([0, 0].map(() => api('ord00001', 'POST', 'sing/shoot', {start: 10.5, dur: 180})));
ok('bam dup chi 1 lan duoc nhan', two.map(x => x.status).sort().join() === '200,409', two.map(x => x.status).join());
// May do thay tieng lech: giu lai cho nguoi duyet, khach chua thay video; qua 24 gio khong ai duyet thi tu giao
v = await until('ord00001', x => x.shoot?.checking);
ok('nghi lech thi giu lai', v.shoot.checking && v.shoot.stage === 'save' && v.video === null && !v.shoot.error, JSON.stringify(v.shoot));
{
  const row = async () => JSON.parse((await db.prepare("SELECT sing_video s FROM orders WHERE id = 'ord00001'").first()).s);
  const w = await mf.getWorker();
  await w.scheduled({cron: '* * * * *'});
  const s = await row();
  ok('chua qua 24 gio thi van giu, chua gui email', s.shoot.stage === 'review' && !s.emailed && !s.active && s.shoot.review.cams.every(i => i % 3 !== 1) && s.shoot.review.cams.length > 0, JSON.stringify(s.shoot.review));
  s.shoot.review.at -= 25 * 3600_000;
  await db.prepare("UPDATE orders SET sing_video = ? WHERE id = 'ord00001'").bind(JSON.stringify(s)).run();
  await w.scheduled({cron: '* * * * *'});
}
v = await until('ord00001', x => x.shoot?.stage === 'ready');
ok('quay xong', v.shoot?.stage === 'ready' && !!v.video, JSON.stringify(v.shoot));
const N = joins[0].points.length - 1;
ok('moi doan gui 1 lan + 1 quay lai', N >= 8 && N <= 12 && submits.length === N + 1, `${N} ${submits.length}`);
ok('tham so quay', submits.every(b => b.h3 && b.resolution === '768P' && b.ratio === '16:9' && /^([5-9]|1[0-5])$/.test(b.duration) && b.imageUrls.length === 2 && b.audioUrls.length === 1));
ok('moi doan dung chung mo ta trang phuc va anh khach', submits.every(b => b.prompt.includes('Exact wardrobe: AO_XANH co tru') && b.prompt.includes('<<<image_1>>>')));
ok('chat luong bao cho khach', v.video.height === 720 && v.shoot.shot === 1 && v.shoot.cams.join() === 'done,done,done');
ok('khong lo mo ta trang phuc', !JSON.stringify(v).includes('AO_XANH'));
const p = joins[0].points;
ok('ghep bang logo moi', joins[0].logo === 2, String(joins[0].logo));
ok('doan <= 2 phut, moi clip 5-15 giay', p.at(-1) - p[0] <= 120 && p.every((x, i) => !i || (x - p[i - 1] >= 4.99 && x - p[i - 1] <= 15.005)), p.join());
ok('doi goc o khoang nghi', p.slice(1, -1).every(c => LINES.every(l => c <= l.start || c >= l.end)), p.join());
const range = await mf.dispatchFetch(`https://v1.test${v.video.url}`, {headers: {Range: `bytes=${PART - 10}-${PART + 10}`}});
ok('Range 206', range.status === 206);
{
  const names = await Promise.all([v.video.downloadUrl, v.video.url].map(async u => {
    const r = await get(u);
    ok('tai du file', (await r.arrayBuffer()).byteLength === MP4);
    return r.headers.get('content-disposition') ?? '';
  }));
  const job = JSON.parse((await db.prepare("SELECT sing_video s FROM orders WHERE id = 'ord00001'").first()).s).file.jobId.slice(0, 6);
  // Ca nut tai lan menu cua trinh phat deu ra ten theo bai, kem ma ban dung
  ok('ten file theo bai', names[0].startsWith('attachment; ') && names[1].startsWith('inline; ') && names.every(n => n.includes(` - video hat - ${job}.mp4"`) && decodeURIComponent(n.split("UTF-8''")[1]).endsWith(` - video hát - ${job}.mp4`)), names.join(' | '));
}
// File hon 1 phan: phai tra du khoang duoc xin (iPhone bao loi neu nhan it hon), dung tung byte
{
  const kv = await mf.getKVNamespace('BLOBS');
  const whole = Uint8Array.from({length: MP4}, (_, i) => (i * 31 + (i >> 8)) & 255);
  const parts = (await kv.list({prefix: 'singmp4/ord00001/'})).keys.map(k => k.name).sort();
  for (const [i, k] of parts.entries()) await kv.put(k, whole.slice(i * PART, (i + 1) * PART), {metadata: {contentType: 'video/mp4'}});
  for (const [h, a, z] of [[`bytes=0-1`, 0, 1], [`bytes=0-${MP4 - 1}`, 0, MP4 - 1], ['bytes=0-', 0, MP4 - 1], [`bytes=${PART - 10}-${PART + 10}`, PART - 10, PART + 10], [`bytes=${PART}-`, PART, MP4 - 1], ['bytes=-5', MP4 - 5, MP4 - 1]]) {
    const r = await mf.dispatchFetch(`https://v1.test${v.video.url}`, {headers: {Range: h}});
    const got = Buffer.from(await r.arrayBuffer());
    ok(`Range ${h}`, parts.length === 2 && r.status === 206 && r.headers.get('content-range') === `bytes ${a}-${z}/${MP4}` && r.headers.get('content-length') === String(z - a + 1) && got.equals(Buffer.from(whole.subarray(a, z + 1))), `${r.status} ${r.headers.get('content-range')} ${got.length}`);
  }
  ok('Range ngoai file', (await mf.dispatchFetch(`https://v1.test${v.video.url}`, {headers: {Range: `bytes=${MP4}-`}})).status === 416);
}
ok('xong roi khong ve/quay moi', (await api('ord00001', 'POST', 'sing/shoot', {start: 0, dur: 180})).status === 409 && (await photo('ord00001')).status === 409);

// ── Chia se ──
const code = (await db.prepare("SELECT share_code c FROM orders WHERE id = 'ord00001'").first()).c;
let s = await (await get(`/api/s/${code}`)).json();
ok('mac dinh khong hien', s.sing === null && (await get(`/api/sing/ord00001/video?share=${code}`)).status === 403);
await api('ord00001', 'PUT', 'sing', {onShare: true});
s = await (await get(`/api/s/${code}`)).json();
ok('bat thi hien', s.sing?.start === p[0] && (await get(s.sing.url)).status === 200);
ok('anh khong lo qua link chia se', (await get(`/api/sing/ord00001/photo?share=${code}`)).status === 403);

// ── Anh bia o trang nghe va album chia se: link trong API phai mo duoc, thieu ma chia se thi khong ──
{
  const before = (await db.prepare("SELECT takes FROM orders WHERE id = 'ord00001'").first()).takes;
  const cover = '/api/media/cover/ord00001/0';
  await db.prepare("UPDATE orders SET takes = ? WHERE id = 'ord00001'").bind(JSON.stringify(JSON.parse(before).map(t => ({...t, coverUrl: cover})))).run();
  for (const n of ['0', '1']) await kv.put(`cover/ord00001/${n}`, 'jpg', {metadata: {contentType: 'image/jpeg'}});
  await db.prepare("INSERT INTO albums (code, created_at, updated_at, edit_token, order_ids) VALUES ('albumcov', 1, 1, 'x', '[\"ord00001\"]')").run();
  const share = (await (await get(`/api/s/${code}`)).json()).coverUrl;
  const track = (await (await get('/api/a/albumcov')).json()).tracks[0]?.coverUrl;
  ok('anh bia trang nghe', !!share && (await get(share)).status === 200, share);
  ok('anh bia trong album', !!track && (await get(track)).status === 200, track);
  ok('anh bia thieu ma chia se', (await get(cover)).status === 403);
  const html = await (await get(`/s/${code}`)).text();
  ok('khong lap ma chia se o og:image', !/share=[^"]*share=/.test(html));
  await db.prepare("DELETE FROM albums WHERE code = 'albumcov'").run();
  await db.prepare("UPDATE orders SET takes = ? WHERE id = 'ord00001'").bind(before).run();
}

// ── Trang Xuong video: chi email duoc duyet; prompt dung ban da gui ──
{
  const {createHash} = await import('node:crypto');
  const login = async email => {
    await db.prepare('INSERT INTO users (email, name, created_at, last_login_at, last_seen_at) VALUES (?, ?, 1, 1, ?)').bind(email, 'Thu', Date.now()).run();
    await db.prepare('INSERT INTO sessions (token_hash, email, created_at, expires_at) VALUES (?, ?, 1, ?)').bind(createHash('sha256').update(`s-${email}`).digest('hex'), email, Date.now() + 1e6).run();
    return {Cookie: `ss_sid=s-${email}`};
  };
  const yes = await login('duoc@thu.invalid');
  const no = await login('khong@thu.invalid');
  const lab = (u, headers) => mf.dispatchFetch(`https://v1.test/api/lab${u}`, {headers});
  const paths = ['/videos', '/videos/ord00001', ...['photo', 'song', 'final', 'clip0', `clip${N - 1}`].map(k => `/media/ord00001/${k}`)];
  const codes = async h => (await Promise.all(paths.map(async u => (await lab(u, h)).status))).join();
  ok('lab: chua co danh sach thi khong ai vao', await codes(yes) === paths.map(() => 403).join(), await codes(yes));
  await kv.put('lab/emails', 'khac@thu.invalid\n Duoc@thu.invalid \n');
  ok('lab: chua dang nhap', await codes({}) === paths.map(() => 401).join());
  ok('lab: token don khong thay duoc dang nhap', (await lab('/videos/ord00001', {'X-Order-Token': 'tokord00001'})).status === 401);
  ok('lab: email la bi chan', await codes(no) === paths.map(() => 403).join());
  ok('lab: me', (await (await lab('/me', no)).json()).user.allowed === false && (await (await lab('/me', {})).json()).user === null);
  ok('lab: email duoc duyet', await codes(yes) === paths.map(() => 200).join(), await codes(yes));
  const list = (await (await lab('/videos', yes)).json()).items;
  ok('lab: danh sach', list.length === 1 && list[0].badge === `${Array.from({length: N}, (_, i) => i % 3).filter(x => x !== 1).length} clip lệch` && list[0].tone === 'bad', JSON.stringify(list));
  const one = await (await lab('/videos/ord00001', yes)).json();
  ok('lab: prompt dung ban da gui', one.cams.every(c => c.promptExact && submits.some(b => b.prompt === c.prompt)) && new Set(one.cams.map(c => c.prompt)).size === 3);
  ok('lab: so do, tien, thoi gian, ma task', one.cams.every((c, i) => JSON.stringify(c.sync) === JSON.stringify(SYNC[i % 3]) && c.cost === 1 && c.tookMs >= 0 && tasks.has(c.task) && c.end - c.start <= c.secs), JSON.stringify(one.cams.map(c => ({...c, prompt: 0}))));
  ok('lab: khong luu dem', (await lab('/videos/ord00001', yes)).headers.get('cache-control') === 'no-store');
  const cr = await lab('/media/ord00001/clip1', {...yes, Range: 'bytes=10-19'});
  ok('lab: clip Range', cr.status === 206 && cr.headers.get('content-range') === 'bytes 10-19/5000');
  // Link bi mat
  const enter = key => mf.dispatchFetch('https://v1.test/api/lab/enter', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({key})});
  const K = 'k'.repeat(32);
  ok('lab: chua dat ma thi link nao cung hong', (await enter(K)).status === 403 && (await enter('')).status === 403 && (await enter(undefined)).status === 403);
  await kv.put('lab/key', 'ngan');
  ok('lab: ma qua ngan coi nhu chua dat', (await enter('ngan')).status === 403);
  await kv.put('lab/key', `${K}\n`);
  ok('lab: sai ma', (await enter(`${K}x`)).status === 403 && await codes({Cookie: 'ss_lab=sai'}) === paths.map(() => 401).join());
  const er = await enter(K);
  const set = er.headers.get('set-cookie') ?? '';
  const link = {Cookie: set.split(';')[0]};
  ok('lab: dung ma', er.status === 200 && /HttpOnly/.test(set) && /Secure/.test(set) && /Path=\/api\/lab/.test(set), set.replace(K, ''));
  ok('lab: vao bang link', await codes(link) === paths.map(() => 200).join() && (await (await lab('/me', link)).json()).user.link === true);
  await kv.put('lab/key', 'm'.repeat(32));
  ok('lab: doi ma thi link cu het tac dung', await codes(link) === paths.map(() => 401).join());
  // Don cu: clip khong co kich thuoc, ma task, so do; prompt dung lai
  const st = JSON.parse((await db.prepare("SELECT sing_video s FROM orders WHERE id = 'ord00001'").first()).s);
  const cu = structuredClone(st);
  for (const c of cu.shoot.cams) c.clip = {id: c.clip.id, parts: c.clip.parts};
  await add('ordcu001');
  for (const c of cu.shoot.cams) await kv.put(`singclip/ordcu001/${c.clip.id}/0`, new Uint8Array(777));
  await db.prepare('UPDATE orders SET sing_video = ? WHERE id = ?').bind(JSON.stringify(cu), 'ordcu001').run();
  const old = await (await lab('/videos/ordcu001', yes)).json();
  ok('lab: don cu', old.badge === 'Chưa đo' && old.cams.every(c => !c.promptExact && c.prompt.includes('<<<audio_1>>>')) && (await lab('/media/ordcu001/clip0', yes)).headers.get('content-length') === '777');
  await db.prepare("DELETE FROM orders WHERE id = 'ordcu001'").run();
  sync = null; // may ghep do loi: van ra video
}

// ── Quay lai 1 goc; gui clip di ghep: c0 qua cham (het gio luot nay), c1 loi 1 lan ──
puts.length = 0;
badPut.set('c0.0', 16_000).set('c1.0', 'loi');
const again = Array.from({length: N}, (_, i) => i).filter(i => i % 3 === 1).length;
v = await api('ord00001', 'POST', 'sing/reshoot', {cam: 1});
ok('quay lai giu video cu', v.status === 200 && !!v.video && v.reshootsLeft === 0);
v = await until('ord00001', x => x.shoot?.stage === 'ready', 400);
ok('chi quay cac doan cua 1 goc', submits.length === N + 1 + again && joins.length === 2, `${submits.length} ${again}`);
ok('gui clip tiep tu cho dang do, khong lam lai tu dau', puts.join() === ['c0.0', 'c1.0', ...Array.from({length: N - 1}, (_, i) => `c${i + 1}.0`)].join(), puts.join());
ok('het luot quay lai', (await api('ord00001', 'POST', 'sing/reshoot', {cam: 0})).status === 409);
ok('xoa file mp4 cu', (await kv.list({prefix: 'singmp4/ord00001/'})).keys.length === 2);

// ── Hong han roi thu lai: giu goc da xong ──
MP4 = 4000;
await add('ord00002');
await buy('ord00002', ['song', 'sing']);
await toShoot('ord00002');
submits.length = 0;
camFails = 3;
await api('ord00002', 'POST', 'sing/shoot', {start: 10.5, dur: 100});
v = await until('ord00002', x => ['failed', 'ready'].includes(x.shoot?.stage));
if (v.shoot.stage === 'failed') v = (await api('ord00002', 'POST', 'sing/shoot', {start: 10.5, dur: 100}), await until('ord00002', x => x.shoot?.stage === 'ready'));
ok('loi roi van quay xong', v.shoot?.stage === 'ready', JSON.stringify(v.shoot));
ok('khong quay thua', submits.length === joins.at(-1).points.length - 1 + 3, String(submits.length));

// ── Vi het tien: bam lai bao nhieu lan cung khong mat luot; nap tien la quay duoc ──
const done = x => ['failed', 'ready'].includes(x.shoot?.stage);
const state = async id => JSON.parse((await db.prepare('SELECT sing_video s FROM orders WHERE id = ?').bind(id).first()).s);
await add('ord00005');
await buy('ord00005', ['song', 'sing']);
await toShoot('ord00005');
submits.length = 0;
wallet = 0;
for (let i = 0; i < 10; i++) {
  v = await api('ord00005', 'POST', 'sing/shoot', {start: 10.5, dur: 100});
  if (v.status !== 200) break;
  v = await until('ord00005', done);
}
ok('vi rong: bam 10 lan van bam duoc', v.shoot?.stage === 'failed' && (await state('ord00005')).submits === 0, JSON.stringify(v));
ok('vi rong: noi dung chua mat luot, khong lo ly do', v.shoot?.error?.includes('chưa mất lượt') && !/balance|top up/i.test(JSON.stringify(v)));
// Don hong tu truoc ban sua: da bi tru 9 luot
const old = await state('ord00005');
await db.prepare('UPDATE orders SET sing_video = ? WHERE id = ?').bind(JSON.stringify({...old, submits: 30}), 'ord00005').run();
wallet = 1;
hold = true;
await api('ord00005', 'POST', 'sing/shoot', {start: 10.5, dur: 100});
v = await until('ord00005', x => x.shoot?.cams.includes('run'));
v = await api('ord00005', 'GET', 'sing');
ok('can vi giua chung: goc dang quay khong bi bo', v.shoot.stage === 'shoot' && v.shoot.cams.join() === 'run,wait,wait' && v.shoot.shot === 0, JSON.stringify(v.shoot));
hold = false;
v = await until('ord00005', done);
ok('goc da quay duoc giu', v.shoot.stage === 'failed' && v.shoot.cams.join() === 'run,wait,wait' && v.shoot.shot > 0, JSON.stringify(v.shoot));
wallet = Infinity;
await api('ord00005', 'POST', 'sing/shoot', {start: 10.5, dur: 100});
v = await until('ord00005', done);
ok('nap tien xong chi quay not phan con lai', v.shoot.stage === 'ready' && submits.length === joins.at(-1).points.length - 1, `${v.shoot.stage} ${submits.length}`);

// ── Vi khong du ca video: khong quay, khong ton tien, watchdog biet ngay ──
const short = () => kv.get('health/wallet-short', 'json');
ok('het tien giua chung cung bao watchdog', (await short())?.need > 0);
await kv.delete('health/wallet-short');
await add('ord00006');
await buy('ord00006', ['song', 'sing']);
await toShoot('ord00006');
submits.length = 0;
usd = 5;
v = await api('ord00006', 'POST', 'sing/shoot', {start: 10.5, dur: 100});
ok('vi thieu: khong quay', v.status === 503 && v.error.includes('chưa mất lượt') && !submits.length && !(await state('ord00006')).shoot && (await state('ord00006')).submits === 0, JSON.stringify(v));
let need = (await short())?.need;
ok('vi thieu: ghi so tien can', need > 7 && need < 9, String(need));
usd = need - 0.5;
ok('thieu mot chut cung khong quay', (await api('ord00006', 'POST', 'sing/shoot', {start: 10.5, dur: 100})).status === 503);
// Da co san vai clip: chi can du tien cho phan con lai
usd = 999;
wallet = 6;
await api('ord00006', 'POST', 'sing/shoot', {start: 10.5, dur: 100});
v = await until('ord00006', done);
ok('vi can giua chung giu clip', v.shoot.stage === 'failed' && (await state('ord00006')).shoot.failedAt > t0, JSON.stringify(v.shoot));
wallet = Infinity;
usd = need - 0.5;
submits.length = 0;
v = await api('ord00006', 'POST', 'sing/shoot', {start: 10.5, dur: 100});
ok('quay not: tinh tien phan con lai', v.status === 200, JSON.stringify(v));
hold = true;
// Video khac dang quay do: tien cua no cung phai chua ra
await until('ord00006', x => x.shoot?.stage === 'shoot');
await add('ord00007');
await buy('ord00007', ['song', 'sing']);
await toShoot('ord00007');
usd = need + 0.2;
ok('chua tien cho video dang quay', (await api('ord00007', 'POST', 'sing/shoot', {start: 10.5, dur: 100})).status === 503);
hold = false;
v = await until('ord00006', done);
ok('quay not xong', v.shoot.stage === 'ready' && !(await state('ord00006')).shoot.failedAt, JSON.stringify(v.shoot));
usd = 1;
const before = (await api('ord00006', 'GET', 'sing')).reshootsLeft;
v = await api('ord00006', 'POST', 'sing/reshoot', {cam: 1});
ok('quay lai goc khi vi thieu: khong mat luot, video cu con', v.status === 503 && (await api('ord00006', 'GET', 'sing')).reshootsLeft === before && before > 0 && !!(await api('ord00006', 'GET', 'sing')).video, JSON.stringify(v));
usd = null;
ok('khong hoi duoc so du thi van quay', (await api('ord00007', 'POST', 'sing/shoot', {start: 10.5, dur: 100})).status === 200);
await until('ord00007', done);
usd = 999;

// ── Khach xoa giua luc quay ──
await add('ord00003');
await buy('ord00003', ['song', 'sing']);
await toShoot('ord00003');
hold = true;
await api('ord00003', 'POST', 'sing/shoot', {start: 10.5, dur: 100});
await until('ord00003', x => x.shoot?.cams.every(c => c === 'run'));
v = await api('ord00003', 'DELETE', 'sing');
hold = false;
ok('xoa khi dang quay', v.deleted && !v.photoUrl && !v.shoot && !v.video);
await new Promise(r2 => setTimeout(r2, 300));
v = await api('ord00003', 'GET', 'sing');
const left = (await Promise.all(['singphoto', 'singsheet', 'singclip', 'singmp4'].map(x => kv.list({prefix: `${x}/ord00003/`})))).flatMap(x => x.keys);
ok('khong con file, khong song lai', v.deleted && !v.shoot && !left.length, JSON.stringify([v, left]));

// ── Cron day tiep khi khach dong tab ──
await add('ord00004');
await buy('ord00004', ['song', 'sing']);
await toShoot('ord00004');
busy = 2;
submits.length = 0;
await api('ord00004', 'POST', 'sing/shoot', {start: 0, dur: 60});
const w = await mf.getWorker();
for (let i = 0; i < 12; i++) {
  await w.scheduled({cron: '* * * * *'});
  await new Promise(r2 => setTimeout(r2, 150));
}
ok('cron tu lam xong', JSON.parse((await db.prepare("SELECT sing_video s FROM orders WHERE id = 'ord00004'").first()).s).shoot.stage === 'ready');
ok('het cho xep hang thi cho, khong tinh la loi', busy === 0 && submits.length === joins.at(-1).points.length - 1 && (await state('ord00004')).submits === submits.length, String(submits.length));
ok('khong goi ra ngoai', !outside.length, outside.join());

// ── Don H3 da quay 2K (khong co shoot.res): quay lai 1 goc van 2K cho dong co ──
{
  const st = await state('ord00004');
  ok('don moi ghi 768P', st.shoot.res === '768P');
  const {res: _r, ...shoot} = st.shoot;
  await db.prepare('UPDATE orders SET sing_video = ? WHERE id = ?').bind(JSON.stringify({...st, shoot}), 'ord00004').run();
  submits.length = 0;
  await api('ord00004', 'POST', 'sing/reshoot', {cam: 2});
  v = await until('ord00004', done);
  ok('don 2K cu quay lai van 2K', v.shoot.stage === 'ready' && v.video.height === 1440 && submits.length > 0 && submits.every(b => b.h3 && b.resolution === '2K'), `${v.video?.height} ${submits.map(b => b.resolution + b.duration)}`);
  await db.prepare('UPDATE orders SET sing_video = ? WHERE id = ?').bind(JSON.stringify(st), 'ord00004').run();
}

// ── Don cu quay bang HappyWan (3 doan dai, khong co shoot.model), tu to nhan vat: quay lai van dung HappyWan va to do ──
{
  const st = await state('ord00004');
  await kv.put('singsheet/ord00004/tocu', new Uint8Array(2000));
  const {photo: _p, look: _l, model: _m, res: _r, ...shoot} = st.shoot;
  Object.assign(shoot, {points: [0, 40, 80, 120], secs: [40, 40, 40], cams: shoot.cams.slice(0, 3)});
  await db.prepare('UPDATE orders SET sing_video = ? WHERE id = ?').bind(JSON.stringify({...st, draws: 1, sheet: {id: 'tocu', status: 'ready', tries: 1, at: 1}, shoot: {...shoot, sheet: 'tocu'}}), 'ord00004').run();
  submits.length = 0;
  await api('ord00004', 'POST', 'sing/reshoot', {cam: 2});
  v = await until('ord00004', done);
  ok('don cu quay lai duoc', v.shoot.stage === 'ready' && submits.length === 1 && !submits[0].h3 && submits[0].duration === '40' && submits[0].prompt.includes('large facial portrait') && !submits[0].prompt.includes('WARDROBE'), JSON.stringify(v.shoot));
}

console.log(`${pass} dat, ${bad.length} loi, ${Math.round((Date.now() - t0) / 1000)} giay`);
for (const b of bad) console.log(' -', b);
await Promise.race([mf.dispose(), new Promise(r2 => setTimeout(r2, 3000))]);
process.exit(bad.length ? 1 : 0);
