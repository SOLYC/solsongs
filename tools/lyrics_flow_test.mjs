// Kiem tra tron luong tao bai trong Miniflare: don moi, dich vu AI hong roi song lai, don cu ghi nguoi viet khac, viet loi moi,
// Suno tra file khong phai mp3.
// OpenAI va RunningHub la ban gia, khong ton tien.     node tools/lyrics_flow_test.mjs
import {workerModules} from './worker_modules.mjs';
import {execSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readdirSync, readFileSync} from 'node:fs';
import {convertV4MiniflareOptions, Miniflare, Response as R} from 'miniflare';

const OUT = '.wrangler/lyrics-test';
execSync(`npx wrangler deploy --dry-run --outdir ${OUT}`, {stdio: 'pipe'});
let pass = 0;
const bad = [];
const ok = (name, cond, extra = '') => (cond ? pass++ : bad.push(`${name} ${extra}`));

const S = (name, kind, lines) => ({name, kind, lines});
const LYRICS = {title: 'Mẹ Thu ơi', sections: [S('Verse 1', 'verse', ['Con nhớ mẹ']), S('Chorus', 'chorus', ['Mẹ Thu ơi'])]};
let openai = 200;
let rh = 200;
let llm = [];
const suno = [];
// File nhac gia: 2000 khung MPEG layer III 128k (52 giay), va file .mp4 (Opus) nhu RunningHub co luc tra
const MP3 = new Uint8Array(417 * 2000);
for (let i = 0; i < MP3.length; i += 417) MP3.set([0xff, 0xfb, 0x90, 0x64], i);
const MP4 = new TextEncoder().encode('\0\0\0\x1cftypisom Opus');
const done = {};
let modal = 200;
let converted = 0;
let stems = 0;
let stemDown = false;
let sunoFail = '';
let stemWav = null;
const answer = b => {
  if (b.reasoning_effort === 'medium') return LYRICS;
  return /music director/i.test(b.messages[0].content)
    ? {style: 'soft piano, strings, slow groove, warm bass', vocal: 'warm', bpm: 72, exclude: [], arrangement: {verse: 'soft piano'}}
    : {narrator: 'con', recipient: 'mẹ', emotion: 'nhớ', details: ['đạp xe'], message: 'thương mẹ'};
};
async function outboundService(req) {
  const u = new URL(req.url);
  const b = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
  if (u.host === 'api.openai.com') {
    llm.push('oa');
    return openai === 200 ? R.json({choices: [{message: {content: JSON.stringify(answer(b))}}], usage: {prompt_tokens: 10, completion_tokens: 5}}) : R.json({error: {message: 'x'}}, {status: openai});
  }
  if (u.pathname.endsWith('/chat/completions')) {
    llm.push('rh');
    const text = JSON.stringify(answer(b));
    return rh === 200 ? new R(`data: ${JSON.stringify({choices: [{delta: {content: text}, finish_reason: 'stop'}], usage: {prompt_tokens: 10, completion_tokens: 5}})}\n\ndata: [DONE]\n\n`) : new R('<html>502</html>', {status: rh});
  }
  if (u.pathname.endsWith('/media/upload/binary')) return R.json({code: 0, data: {download_url: 'https://file.test/up.mp3'}});
  if (u.pathname.endsWith('/stem-song')) {
    stems++;
    return stemDown ? R.json({errorCode: '1', errorMessage: 'busy'}, {status: 400}) : R.json({taskId: 'stem'});
  }
  if (u.host === 'slides.test' && u.pathname === '/stem') return modal === 200 ? R.json({callId: 'fc-test0001'}) : new R('x', {status: modal});
  if (u.host === 'slides.test' && u.pathname.startsWith('/stem/')) return stemWav ? new R(stemWav) : R.json({status: 'running'}, {status: 202});
  if (u.host === 'slides.test' && u.pathname === '/listen') return R.json({callId: 'fc-hear0001'});
  if (u.host === 'slides.test' && u.pathname.startsWith('/listen/')) {
    return R.json({again: null, sec: 5, words: ['Con', 'nhớ', 'mẹ', 'Mẹ', 'Thu', 'ơi'].map((word, i) => ({word, start: 2 + i, end: 2.8 + i}))});
  }
  if (u.pathname.includes('suno')) {
    if (sunoFail) return R.json({errorCode: '1', errorMessage: sunoFail}, {status: 400});
    suno.push(b);
    return R.json({taskId: `s${suno.length}`});
  }
  if (u.pathname.endsWith('/query')) {
    const ext = done[b.taskId];
    if (ext === 'fail') return R.json({taskId: b.taskId, status: 'FAILED', errorMessage: 'The model is currently busy'});
    if (ext === 'mixed') return R.json({taskId: b.taskId, status: 'SUCCESS', results: ['1.mp3', '2.mp4', '3.jpg', '4.jpg'].map(f => ({url: `https://file.test/${f}`, outputType: f.split('.')[1]}))});
    if (!ext) return R.json({taskId: b.taskId, status: 'RUNNING'});
    return R.json({taskId: b.taskId, status: 'SUCCESS', results: [1, 2].map(n => ({url: `https://file.test/${n}.${ext}`, outputType: ext}))});
  }
  if (u.host === 'file.test') return new R(u.pathname.endsWith('.mp3') ? MP3 : MP4);
  if (u.host === 'slides.test' && u.pathname === '/mp3') {
    converted++;
    return req.headers.get('authorization') === 'Bearer svc' && modal === 200 ? new R(MP3) : new R('x', {status: modal === 200 ? 401 : modal});
  }
  return new R('blocked', {status: 599});
}
const mf = new Miniflare(convertV4MiniflareOptions({
  modules: workerModules(OUT), compatibilityDate: '2026-11-01', port: 0, d1Databases: {DB: 'lyrics-test'}, kvNamespaces: ['BLOBS'],
  serviceBindings: {ASSETS: () => new R('x')},
  bindings: {APP_ENV: 'staging', APP_BASE_URL: 'https://v1.test', RUNNINGHUB_API_KEY: 'k', OPENAI_API_KEY: 'o', SLIDES_URL: 'https://slides.test', SVC_TOKEN: 'svc'},
  outboundService,
}));
const db = await mf.getD1Database('DB');
const statements = sql => `${sql.replace(/--.*$/gm, '')};`.match(/\s*CREATE TRIGGER[\s\S]*?END;|[^;]+;/g)?.map(s => s.trim()).filter(s => !/^;*$/.test(s)) ?? [];
for (const f of readdirSync('migrations').sort()) for (const s of statements(readFileSync(`migrations/${f}`, 'utf8'))) await db.prepare(s).run();

const answers = {rel: 'me', you: 'mẹ', me: 'con', name: 'Thu', occ: 'sinh_nhat', genre: 'ballad', voice: 'female', tempo: 'vua', mood: 'cam_dong', decade: '2020s', inst: 'auto', qualities: '', memories: 'Mẹ đạp xe', dedication: '', sender: ''};
const brief = {name: 'Thu', you: 'mẹ', me: 'con', occLabel: 'Sinh nhật', genreLabel: 'Ballad Việt', sender: '', dedication: '', memories: ['Mẹ đạp xe'], qualities: '', voice: 'female'};
const add = async (id, more = {}) => {
  const o = {id, created_at: Date.now(), updated_at: Date.now(), stage: 'lyrics', writer: 'sol', answers: JSON.stringify({...answers, writer: more.writer ?? 'sol'}), brief: JSON.stringify(brief), round: 0, owner_token: `tok${id}`, email_status: 'skipped', ...more};
  await db.prepare(`INSERT INTO orders (${Object.keys(o).join(',')}) VALUES (${Object.keys(o).map(() => '?').join(',')})`).bind(...Object.values(o)).run();
};
// Phien dang nhap gia trong database cua test: tao lai bai can dang nhap
const insert = async (table, o) => {
  const {results} = await db.prepare(`PRAGMA table_info(${table})`).all();
  const v = Object.fromEntries(results.filter(c => c.name in o || (c.notnull && c.dflt_value === null)).map(c => [c.name, o[c.name] ?? (/INT/i.test(c.type) ? 1 : 'x')]));
  await db.prepare(`INSERT INTO ${table} (${Object.keys(v).join(',')}) VALUES (${Object.keys(v).map(() => '?').join(',')})`).bind(...Object.values(v)).run();
};
await insert('users', {email: 'a@b.test', name: 'A', created_at: Date.now(), last_seen_at: Date.now()});
await insert('sessions', {token_hash: createHash('sha256').update('phien').digest('hex'), email: 'a@b.test', created_at: Date.now(), expires_at: Date.now() + 1e9});
const row = id => db.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first();
const call = async (id, path = '', body) => {
  llm = [];
  const r = await mf.dispatchFetch(`https://v1.test/api/orders/${id}${path}`, {method: body ? 'POST' : 'GET', headers: {'X-Order-Token': `tok${id}`, Cookie: 'ss_sid=phien', 'Content-Type': 'application/json'}, body: body && JSON.stringify(body)});
  await r.text();
  return r.status;
};
const finish = async id => {
  for (let i = 0; i < 5 && (await row(id)).stage === 'lyrics'; i++) await call(id);
  return row(id);
};

await add('new00001');
await call('new00001');
ok('chi goi OpenAI', llm.length >= 2 && llm.every(x => x === 'oa'), llm.join());
let o = await finish('new00001');
ok('toi buoc thu am', o.stage === 'producer' && o.round >= 1 && o.llm_tokens > 0 && suno.length === 1, `${o.stage} ${o.error}`);
ok('co phan tich va phoi nhac', JSON.parse(o.brief).analysis.message === 'thương mẹ' && suno[0].prompt.includes('soft piano') && suno[0].tags.includes('slow groove'));
ok('bai toi da 2 phut', suno[0].duration === 117, suno[0].duration);

await add('old00001', {writer: 'claude'});
o = await finish('old00001');
ok('don cu ghi nguoi viet khac van chay', o.stage === 'producer', o.error);

openai = 503;
await add('oa000001');
o = await finish('oa000001');
ok('OpenAI hong: RunningHub lam tiep', o.stage === 'producer' && llm.includes('rh'), `${o.stage} ${llm}`);

rh = 502;
await add('down0001');
await call('down0001');
o = await row('down0001');
ok('hong ca hai: cho, khong tinh luot', o.stage === 'lyrics' && o.round === 0 && o.busy_until > Date.now() + 20_000, `${o.stage} ${o.round}`);
openai = 200;
await db.prepare("UPDATE orders SET busy_until = NULL WHERE id = 'down0001'").run();
o = await finish('down0001');
ok('song lai: lam tiep', o.stage === 'producer', o.error);

await add('regen001', {stage: 'ready', owner_email: 'a@b.test', unlocked_at: Date.now(), lyrics: JSON.stringify(LYRICS), title: 'T', takes: '[{"audioUrl":"/a","coverUrl":null}]', chosen: 0});
const before = suno.length;
ok('nhan yeu cau viet loi moi', (await call('regen001', '/regen', {mode: 'lyrics'})) === 200);
await new Promise(r => setTimeout(r, 400));
ok('khong viet trong waitUntil', llm.length === 0 && JSON.parse((await row('regen001')).regens)[0].status === 'lyrics', llm.join());
await call('regen001');
const g = JSON.parse((await row('regen001')).regens)[0];
ok('lan hoi tiep viet loi va gui Suno', g.status === 'running' && suno.length === before + 1 && llm.length > 0, JSON.stringify(g).slice(0, 200));

// Suno tra file: mp3 dung luon, dinh dang khac thi doi qua Modal
const kv = await mf.getKVNamespace('BLOBS');
const waiting = {stage: 'producer', lyrics: JSON.stringify(LYRICS), title: 'T', submitted_at: Date.now()};
const isMp3 = async key => {
  const v = await kv.getWithMetadata(key, 'arrayBuffer');
  return !!v.value && new Uint8Array(v.value)[0] === 0xff && v.metadata.contentType === 'audio/mpeg';
};
done.t1 = 'mp3';
await add('song0001', {...waiting, rh_task_id: 't1'});
await call('song0001');
o = await row('song0001');
ok('mp3: xong, khong goi Modal', o.stage === 'ready' && converted === 0 && (await isMp3('audio/song0001/1')) && (await isMp3('preview/song0001/0')), `${o.stage} ${o.error}`);

done.t2 = 'mp4';
modal = 503;
await add('song0002', {...waiting, rh_task_id: 't2'});
await call('song0002');
o = await row('song0002');
ok('Modal hong: cho, don khong hong', o.stage === 'producer' && o.busy_until > Date.now() + 20_000 && !o.error, `${o.stage} ${o.error}`);
modal = 200;
await db.prepare("UPDATE orders SET busy_until = NULL WHERE id = 'song0002'").run();
await call('song0002');
o = await row('song0002');
ok('mp4: doi sang mp3 ca hai ban', o.stage === 'ready' && JSON.parse(o.takes).length === 2 && (await isMp3('audio/song0002/0')) && (await isMp3('audio/song0002/1')) && (await isMp3('preview/song0002/1')), `${o.stage} ${o.error}`);

modal = 503;
await add('song0003', {...waiting, rh_task_id: 't2', submitted_at: Date.now() - 16 * 60_000});
await call('song0003');
o = await row('song0003');
ok('Modal hong qua 15 phut: bao loi', o.stage === 'failed' && /503/.test(o.error), `${o.stage} ${o.error}`);
modal = 422;
await add('song0004', {...waiting, rh_task_id: 't2'});
await call('song0004');
o = await row('song0004');
ok('file hong that: bao loi ngay', o.stage === 'failed' && /hỏng/.test(o.error), `${o.stage} ${o.error}`);

done[g.task] = 'mp4';
modal = 503;
await call('regen001');
o = await row('regen001');
ok('tao lai, Modal hong: van cho', JSON.parse(o.regens)[0].status === 'running' && o.busy_until > Date.now(), o.regens);
modal = 200;
await db.prepare("UPDATE orders SET busy_until = NULL WHERE id = 'regen001'").run();
await call('regen001');
o = await row('regen001');
ok('tao lai: them hai ban mp3', JSON.parse(o.regens)[0].status === 'ready' && JSON.parse(o.takes).length === 3 && (await isMp3('audio/regen001/2')), o.regens);

await add('acous001', {stage: 'ready', takes: '[{"audioUrl":"/a","coverUrl":null}]', acoustic: JSON.stringify({status: 'running', task: 't2', submittedAt: Date.now()})});
await call('acous001');
o = await row('acous001');
ok('ban acoustic: doi sang mp3', JSON.parse(o.acoustic).status === 'ready' && (await isMp3('audio/acous001/acoustic')) && (await isMp3('preview/acous001/acoustic')), o.acoustic);

// 1 task tra 1 ban .mp3 + 1 ban .mp4: van du 2 bai, ca luc tao dau lan luc tao lai
done.mix = 'mixed';
await add('mixed001', {...waiting, rh_task_id: 'mix'});
await call('mixed001');
o = await row('mixed001');
ok('mp3 + mp4: bai dau du 2 ban', o.stage === 'ready' && JSON.parse(o.takes).length === 2 && (await isMp3('audio/mixed001/1')), `${o.stage} ${o.takes}`);
await db.prepare('UPDATE orders SET unlocked_at = 1, chosen = 0, regens = ? WHERE id = ?').bind(JSON.stringify([{mode: 'music', status: 'running', task: 'mix', submittedAt: Date.now(), lyrics: LYRICS}]), 'mixed001').run();
await call('mixed001');
o = await row('mixed001');
ok('mp3 + mp4: tao lai du 2 ban', JSON.parse(o.takes).length === 4 && (await isMp3('audio/mixed001/2')) && (await isMp3('audio/mixed001/3')), o.takes);

// Mua acoustic: chot thanh toan chi ghi fulfillment_jobs, server phai tu thu
const buy = async (id, more = {}) => {
  await add(id, {stage: 'ready', unlocked_at: Date.now(), lyrics: JSON.stringify(LYRICS), title: 'T', takes: '[{"audioUrl":"/a","coverUrl":null}]', chosen: 0, ...more});
  await insert('payment_attempts', {payment_id: `p${id}`, order_id: id, status: 'PAID', txn_ref: `x${id}`, idempotency_key: `k${id}`, currency: 'VND', environment: 'test', provider: 'vnpay', amount_vnd: 198000, chosen: 0});
  for (const product_id of ['song', 'acoustic']) await insert('entitlements', {order_id: id, product_id, payment_id: `p${id}`, granted_at: Date.now()});
  await insert('fulfillment_jobs', {job_id: `j${id}`, order_id: id, payment_id: `p${id}`, product_id: 'acoustic', status: 'QUEUED', attempts: 0, created_at: Date.now(), updated_at: Date.now()});
};
const job = id => db.prepare('SELECT * FROM fulfillment_jobs WHERE order_id = ?').bind(id).first();
const view = async id => (await mf.dispatchFetch(`https://v1.test/api/orders/${id}`, {headers: {'X-Order-Token': `tok${id}`}})).json();
const ac = async id => JSON.parse((await row(id)).acoustic ?? 'null');
await buy('buyac001');
let sent = suno.length;
await Promise.all([call('buyac001'), call('buyac001')]);
let a = await ac('buyac001');
ok('mua acoustic: tu gui Suno dung 1 lan', suno.length === sent + 1 && a?.status === 'running' && /Acoustic/.test(suno.at(-1).title), JSON.stringify(a));
ok('khach thay dang thu', (await view('buyac001')).acoustic?.status === 'running');
done[a.task] = 'mp3';
await call('buyac001');
await call('buyac001');
ok('acoustic xong: co bai, dong viec', (await ac('buyac001')).status === 'ready' && (await job('buyac001')).status === 'COMPLETED' && !!(await view('buyac001')).acoustic.take?.audioUrl);

await buy('buyac002');
sunoFail = 'busy';
await call('buyac002');
let j = await job('buyac002');
ok('Suno tu choi: hen thu lai, khach van thay dang thu', j.status === 'RETRYING' && j.attempts === 1 && (await view('buyac002')).acoustic?.status === 'running', JSON.stringify(j));
sunoFail = '';
sent = suno.length;
await call('buyac002');
ok('chua toi gio thi khong gui', suno.length === sent);
await db.prepare("UPDATE fulfillment_jobs SET updated_at = 1 WHERE order_id = 'buyac002'").run();
await (await mf.getWorker()).scheduled({cron: '* * * * *'});
await new Promise(r => setTimeout(r, 800));
a = await ac('buyac002');
ok('cron tu thu lai', suno.length === sent + 1 && a?.status === 'running', JSON.stringify(a));
done[a.task] = 'fail';
await call('buyac002');
ok('Suno hong giua chung: chua bao loi', (await ac('buyac002')).status === 'failed' && (await view('buyac002')).acoustic?.status === 'running');
await db.prepare("UPDATE fulfillment_jobs SET updated_at = 1, attempts = 6 WHERE order_id = 'buyac002'").run();
await call('buyac002');
ok('het luot thu: bao loi', (await job('buyac002')).status === 'FAILED' && (await view('buyac002')).acoustic?.status === 'failed');
await buy('buyac003');
sunoFail = 'insufficient balance';
await db.prepare("UPDATE fulfillment_jobs SET updated_at = 1, attempts = 5 WHERE order_id = 'buyac003'").run();
await call('buyac003');
ok('vi het tien: khong tinh het luot', (await job('buyac003')).attempts === 3 && (await job('buyac003')).status === 'RETRYING');
sunoFail = '';

// Phu de: RunningHub khong tach duoc giong thi tach tren Modal
const timing = async () => (await mf.dispatchFetch('https://v1.test/api/orders/mixed001/timing?take=0&dur=52', {headers: {'X-Order-Token': 'tokmixed001'}})).json();
const sync = async () => kv.get('sync/mixed001/0', 'json');
const tick = async () => { await (await mf.getWorker()).scheduled({cron: '* * * * *'}); await new Promise(r => setTimeout(r, 500)); };
stemDown = false;
done.stem = 'fail';
let t = await timing();
await new Promise(r => setTimeout(r, 500));
ok('chua do: tra uoc luong', t.measured === false && (await sync()).status === 'stem', JSON.stringify(await sync()));
await tick();
await tick();
let y = await sync();
ok('RunningHub ban 2 lan: chuyen sang Modal', stems === 2 && y.status === 'stem' && y.call === 'fc-test0001', JSON.stringify(y));
await tick();
ok('Modal chua xong: cho', (await sync()).status === 'stem');
// 52 giay WAV 16 kHz: co tieng tu giay 2 den 8
stemWav = new Uint8Array(44 + 52 * 32000);
const dv = new DataView(stemWav.buffer);
for (let i = 2 * 16000; i < 8 * 16000; i++) dv.setInt16(44 + i * 2, i % 16000 < 12000 ? Math.sin(i / 8) * 12000 : 0, true);
await tick();
y = await sync();
t = await timing();
ok('Modal xong: moc do that', y.source === 'modal' && t.measured === true && Math.abs(t.lines[0].start - 2) < 0.5, `${y.note} ${JSON.stringify(t).slice(0, 200)}`);
const has = (step, by, good) => y.log.some(l => l.step === step && l.by === by && l.ok === good && l.info);
ok('nhat ky do: du tung buoc, tung ben', has('tách giọng', 'runninghub', false) && has('gửi tách giọng', 'modal', true) && has('tách giọng', 'modal', true) && has('nghe lời', 'modal', true) && y.log.at(-1).step === 'kết quả' && y.log.at(-1).ok, JSON.stringify(y.log));
ok('ghi ro tach bang gi', y.stemBy?.includes('Demucs') && y.log.at(-1).info.includes('Demucs'), y.stemBy);

// Ban tung do hong (don cu): mo lai sau 30 phut thi do lai, khong dung uoc luong mai
await kv.delete('timing/mixed001/0');
await kv.put('sync/mixed001/0', JSON.stringify({status: 'done', startedAt: 1, processTries: 0, costUsd: 0, source: null, note: 'busy', lines: null}));
await timing();
await new Promise(r => setTimeout(r, 500));
ok('ban tung hong duoc do lai', (await sync()).status === 'stem');
modal = 503;
stemDown = true;
await kv.put('sync/mixed001/0', JSON.stringify({status: 'done', startedAt: 1, processTries: 0, costUsd: 0, source: null, note: 'busy', lines: null, rounds: 2, failedAt: 1}));
await timing();
await new Promise(r => setTimeout(r, 2500));
y = await sync();
ok('hong ca hai: dem dot', y.status === 'done' && y.rounds === 3, JSON.stringify(y));
ok('nhat ky hong: ghi ben nao loi gi', has('gửi tách giọng', 'runninghub', false) && y.log.some(l => l.by === 'modal' && !l.ok && l.info.includes('503')), JSON.stringify(y.log));
const n = stems;
await timing();
await new Promise(r => setTimeout(r, 300));
ok('du 3 dot thi thoi', stems === n);

// Karaoke: link nhac nen tra cho trang phai tai duoc ngay (nut Beat WAV va video karaoke dung chung link nay)
await add('kara0001', {stage: 'ready', owner_email: 'a@b.test', unlocked_at: Date.now(), karaoke_paid: 1, lyrics: JSON.stringify(LYRICS), title: 'T', takes: '[{"audioUrl":"/a","coverUrl":null}]', chosen: 0, pick: '0'});
for (const [i, part] of [[1, 2, 3], [4, 5]].entries()) await kv.put(`beatpart/kara0001/0/${i}`, new Uint8Array(part));
await kv.put('beat/kara0001/0', JSON.stringify({status: 'ready', startedAt: 1, tries: 1, costUsd: 0, parts: 2, bytes: 5}));
const head = {'X-Order-Token': 'tokkara0001', Cookie: 'ss_sid=phien'};
const kara = await (await mf.dispatchFetch('https://v1.test/api/orders/kara0001/karaoke?take=0', {headers: head})).json();
const beat = await mf.dispatchFetch(`https://v1.test${kara.beatUrl}`);
const wav = Buffer.from(await beat.arrayBuffer());
ok('karaoke: tai duoc nhac nen bang link da ky', kara.status === 'ready' && beat.status === 200 && wav.equals(Buffer.from([1, 2, 3, 4, 5])), `${beat.status} ${kara.beatUrl}`);
const status = async u => (await mf.dispatchFetch(`https://v1.test${u}`)).status;
ok('karaoke: khong co chu ky, sai chu ky, chu ky cua ban khac thi chan', (await status('/api/karaoke/kara0001/0/beat.wav')) === 403
  && (await status(String(kara.beatUrl).replace(/sig=../, 'sig=zz'))) === 403 && (await status(String(kara.beatUrl).replace('/0/beat', '/1/beat'))) === 403);

// Anh bia trong email: mo duoc bang link trong email, khong mo duoc file khac, link tran van bi chan
await add('mail0001', {stage: 'ready', owner_email: 'a@b.test', lyrics: JSON.stringify(LYRICS), title: 'T', takes: '[{"audioUrl":"/api/media/audio/mail0001/0","coverUrl":"/api/media/cover/mail0001/0"}]'});
for (const k of ['cover/mail0001/0', 'cover/mail0001/1', 'audio/mail0001/0']) await kv.put(k, new Uint8Array([9]), {metadata: {contentType: 'image/jpeg'}});
const mail = await (await mf.dispatchFetch('https://v1.test/api/orders/mail0001/email', {headers: {'X-Order-Token': 'tokmail0001', Cookie: 'ss_sid=phien'}})).json();
const img = /src="https?:\/\/[^/"]+(\/api\/media\/cover\/[^"]+)"/.exec(mail.html ?? '')?.[1] ?? '';
const got = [await status(img), await status(img.split('?')[0]), await status(img.replace('/0?', '/1?')), await status(img.replace('/cover/', '/audio/')), await status(img.replace(/mail=../, 'mail=zz'))];
ok('email: anh bia mo duoc, chi mo dung anh do', got.join() === '200,403,403,403,403', `${img} ${got}`);

await mf.dispose();
console.log(bad.length ? `${pass} đạt, ${bad.length} hỏng:\n${bad.join('\n')}` : `Đạt cả ${pass} kiểm tra`);
process.exit(bad.length ? 1 : 0);
