// Kiem tra watchdog tron luong trong Miniflare: worker v1 that + watchdog that, dich vu ngoai la ban gia, khong ton tien.
//   node tools/watchdog_test.mjs
import {workerModules} from './worker_modules.mjs';
import {points, title} from './release_notes.mjs';
import {exec} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readdirSync, readFileSync} from 'node:fs';
import net from 'node:net';
import {promisify} from 'node:util';
import {convertV4MiniflareOptions, Miniflare, Response as R} from 'miniflare';

const OUT = '.wrangler/watchdog-test';
const sh = promisify(exec);
await Promise.all([
  sh(`npx wrangler deploy --env staging --dry-run --outdir ${OUT}/v1`),
  sh(`npx wrangler deploy --config wrangler.watchdog.jsonc --dry-run --outdir ${OUT}/dog`),
]);
let pass = 0;
const bad = [];
const ok = (name, cond, extra = '') => (cond ? pass++ : bad.push(`${name} ${typeof extra === 'string' ? extra : JSON.stringify(extra)}`));

// ── Gmail gia (SMTP thuong, khong TLS) ──
let gmailOk = true;
let mails = 0;
const smtp = net.createServer(s => {
  let step = 0;
  s.write('220 hi\r\n');
  s.on('error', () => {});
  s.on('data', d => {
    const t = d.toString();
    if (t.startsWith('EHLO')) return s.write('250-x\r\n250 ok\r\n');
    if (t.startsWith('AUTH')) return (step = 1), s.write('334 a\r\n');
    if (step === 1) return (step = 2), s.write('334 b\r\n');
    if (step === 2) return (step = 0), s.write(gmailOk ? '235 ok\r\n' : '535-5.7.8 Username and Password not accepted. For more information, go to\r\n535 5.7.8  https://support.google.com/mail/?p=BadCredentials box@test.vn abc123 - gsmtp\r\n');
    if (t.startsWith('MAIL')) mails++;
    s.write(t.startsWith('QUIT') ? '221 bye\r\n' : '250 ok\r\n');
  });
});
await new Promise(r => smtp.listen(0, '127.0.0.1', r));

// ── The gioi ben ngoai ──
const w = {vnpay: 302, version: 'ver-1', tag: '', rpcDown: false, wallet: '80.5', openai: 200, openaiErr: {message: 'You have no credits remaining. Add credits to continue.', type: 'insufficient_quota', code: 'credit_balance_exhausted'}, llm: 200, modal: 404, modalHtml: false, siteDown: false, liveDown: false, js: 'text/javascript', hook: 200, forum: false, moved: false, boss: false};
const chat = [];
const calls = [];
const TOKEN = '123:abcdefghijklmnopqrstuvwxyz0123456789';
const HOOK_SECRET = createHash('sha256').update(`solsongs-watchdog:${TOKEN}`).digest('hex');
const outside = [];
async function services(req) {
  const u = new URL(req.url);
  if (u.pathname.endsWith('/accountStatus')) return R.json({code: 0, data: {remainMoney: w.wallet}});
  if (u.host === 'www.runninghub.ai') return w.llm === 200 ? new R(`data: ${JSON.stringify({choices: [{delta: {content: 'OK'}, finish_reason: 'stop'}]})}\n\ndata: [DONE]\n\n`) : R.json({error: {message: 'SECRET_STORY lỗi 502'}}, {status: w.llm});
  if (u.host === 'api.openai.com') return w.openai === 200 ? R.json({choices: [{message: {content: 'OK'}}]}) : R.json({error: w.openaiErr}, {status: w.openai});
  if (u.host === 'challenges.cloudflare.com') return R.json({success: false, 'error-codes': ['invalid-input-response']});
  if (['pay.vnpay.vn', 'sandbox.vnpayment.vn'].includes(u.host)) {
    if (w.vnpay === 'mat') throw new Error('mat ket noi');
    return new R('x', {status: w.vnpay, headers: {Location: '/Payment/Error.html?code=03'}});
  }
  if (u.host.endsWith('.modal.run')) return w.modalHtml ? new R('app stopped', {status: 404}) : R.json({detail: 'x'}, {status: w.modal});
  outside.push(req.url);
  return new R('blocked', {status: 599});
}
async function fromDog(req) {
  const u = new URL(req.url);
  if (u.host === 'api.telegram.org') {
    const [, bot, method] = u.pathname.split('/');
    const b = await req.json();
    calls.push({bot, method, b});
    if (method === 'getMe') return R.json({ok: true, result: {username: 'solsong_bot'}});
    if (method === 'getChat') return R.json({ok: true, result: {is_forum: w.forum, title: 'Solsong Alert'}});
    if (method === 'createChatInviteLink') return w.boss ? R.json({ok: true, result: {invite_link: `https://t.me/+moi${b.chat_id}`}}) : R.json({ok: false, error_code: 400}, {status: 400});
    if (method === 'createForumTopic') return R.json({ok: true, result: {message_thread_id: 77}});
    if (method !== 'sendMessage') return R.json({ok: true, result: {}});
    if (w.moved && b.chat_id !== -100999) return R.json({ok: false, error_code: 400, parameters: {migrate_to_chat_id: -100999}}, {status: 400});
    if (w.hook !== 200) return R.json({ok: false, error_code: w.hook}, {status: w.hook});
    chat.push(b.text);
    return R.json({ok: true, result: {message_id: chat.length}});
  }
  if (u.host === 'solsong.ai') return w.liveDown ? new R('x', {status: 522}) : (await mf.getWorker('songreel-poc')).fetch(req.url, {headers: {Range: req.headers.get('Range') ?? ''}, redirect: 'manual'});
  if (u.host === 'v1.solsong.ai') {
    if (w.siteDown) return new R('x', {status: 522});
    if (w.paused && u.pathname === '/api/payments/readiness') return R.json({status: 'PAUSED', enabled: false, paused: true});
    const v1 = await mf.getWorker('songreel-staging');
    return v1.fetch(req.url, {headers: {Range: req.headers.get('Range') ?? ''}, redirect: 'manual'});
  }
  outside.push(req.url);
  return new R('blocked', {status: 599});
}

const SHIM = `import {WorkerEntrypoint} from 'cloudflare:workers';
export class Health extends WorkerEntrypoint {
  async #w() { const w = await (await fetch('http://ctl.test/')).json(); if (w.rpcDown) throw new Error('down'); return w; }
  async version() { const w = await this.#w(); return {id: w.version, tag: w.tag, at: '2026-12-24T04:38:00.000Z'}; }
  async realVersion() { return this.env.REAL.version(); }
  async compare() { await this.#w(); return this.env.REAL.compare(); }
  async release() { await this.#w(); return this.env.REAL.release(); }
  async check(g) { await this.#w(); return this.env.REAL.check(g); }
  async shareCode() { await this.#w(); return this.env.REAL.shareCode(); }
  async trouble() { await this.#w(); return this.env.REAL.trouble(); }
  async day(n) { await this.#w(); return this.env.REAL.day(n); }
  async openaiSpend() { if ((await this.#w()).noSpend) throw new Error('chua co'); return this.env.REAL.openaiSpend(); }
  async plan() { await this.#w(); return this.env.REAL.plan(); }
  async live(g) { return this.env.LIVE.check(g); }
  async probeStart() { return this.env.REAL.probeStart(); }
  async probeState(id) { return this.env.REAL.probeState(id); }
  async probeEnd() { return this.env.REAL.probeEnd(); }
  async report(b) { await this.#w(); return this.env.REAL.report(b); }
}
export default {async fetch(q, env) { return Response.json(await env.LIVE.check(new URL(q.url).pathname.slice(1).split(','))); }}`;
const v1Script = readFileSync(`${OUT}/v1/index.js`, 'utf8')
  .replace('hostname: "smtp.gmail.com", port: 465', `hostname: "127.0.0.1", port: ${smtp.address().port}`)
  .replace('secureTransport: "on"', 'secureTransport: "off"');
/** Mot ban web: cung ma nguon, database va kho rieng. */
const web = (name, store, more = {}) => ({
  name, modules: workerModules(`${OUT}/v1`, v1Script), compatibilityDate: '2026-11-01', d1Databases: {DB: store}, kvNamespaces: {BLOBS: store},
  serviceBindings: {
    ASSETS: req => (new URL(req.url).pathname.startsWith('/assets/') ? new R('js', {headers: {'Content-Type': w.js}}) : new R('<script type="module" src="/assets/index-abc.js"></script><div id="root">', {headers: {'Content-Type': 'text/html'}})),
  },
  bindings: {
    APP_ENV: 'staging', ADMIN_LOGIN_MOCK: 'true', APP_BASE_URL: 'https://v1.solsong.ai', PAYMENT_PROVIDER: 'vnpay', PAYMENT_ENABLED: 'true', PAYMENT_MOCK_ENABLED: 'true', VNPAY_ENV: 'test', VNPAY_TMN_CODE: 'FAKE',
    RUNNINGHUB_API_KEY: 'k', OPENAI_API_KEY: 'k', SVC_TOKEN: 't', TURNSTILE_SECRET: 's', SMTP_GMAIL_USER: 'box@test.vn', SMTP_GMAIL_APP_PASSWORD: 'p',
    SVC_URL: 'https://svc.modal.run', SLIDES_URL: 'https://slides.modal.run', LIPSYNC_URL: 'https://lip.modal.run', CF_VERSION: {id: 'real', tag: 'abc', timestamp: 'now'}, ...more,
  },
  outboundService: services,
});
const mf = new Miniflare(convertV4MiniflareOptions({
  port: 0,
  workers: [
    {
      name: 'solsongs-watchdog', modules: true, script: readFileSync(`${OUT}/dog/index.js`, 'utf8'), compatibilityDate: '2026-11-01',
      durableObjects: {WATCH: {className: 'Watch', useSQLite: true}}, serviceBindings: {V1: {name: 'shim', entrypoint: 'Health'}, LIVE: {name: 'shim-live', entrypoint: 'Health'}},
      bindings: {TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '-500'}, outboundService: fromDog,
    },
    {name: 'shim-live', modules: true, script: SHIM, compatibilityDate: '2026-11-01', serviceBindings: {REAL: {name: 'songreel-poc', entrypoint: 'Health'}}, outboundService: () => R.json({...w, version: 'live-1', tag: '', rpcDown: w.liveDown})},
    web('songreel-poc', 'dog-live', {APP_ENV: 'test', ADMIN_LOGIN_MOCK: 'false', PAYMENT_MOCK_ENABLED: 'false', APP_BASE_URL: 'https://solsong.ai', ADMIN_SECRET: 'x'.repeat(40), CF_ACCESS_TEAM_DOMAIN: 'doi.cloudflareaccess.com', CF_ACCESS_AUD: 'aud', VNPAY_HASH_SECRET: 'x', VNPAY_PAYMENT_URL: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html', VNPAY_RETURN_URL: 'https://solsong.ai/api/payments/vnpay/return', VNPAY_IPN_URL: 'https://solsong.ai/api/payments/vnpay/ipn'}),
    {name: 'shim', modules: true, script: SHIM, compatibilityDate: '2026-11-01', serviceBindings: {REAL: {name: 'songreel-staging', entrypoint: 'Health'}, LIVE: {name: 'live', entrypoint: 'Health'}}, outboundService: () => R.json(w)},
    web('songreel-staging', 'dog-test'),
    {
      // Ban chinh: VNPAY that, chi de thu muc cong thanh toan
      name: 'live', modules: workerModules(`${OUT}/v1`, v1Script), compatibilityDate: '2026-11-01', d1Databases: {DB: 'dog-test'}, kvNamespaces: {BLOBS: 'live-kv'},
      bindings: {
        APP_ENV: 'production', VNPAY_ENV: 'production', APP_BASE_URL: 'https://solsong.ai', PAYMENT_PROVIDER: 'vnpay', PAYMENT_ENABLED: 'true', VNPAY_TMN_CODE: 'LIVE1', VNPAY_HASH_SECRET: 'x', VNPAY_PAYMENT_URL: 'https://pay.vnpay.vn/vpcpay.html',
        VNPAY_RETURN_URL: 'https://solsong.ai/api/payments/vnpay/return', VNPAY_IPN_URL: 'https://solsong.ai/api/payments/vnpay/ipn', RUNNINGHUB_API_KEY: 'k', CF_VERSION: {id: 'live', tag: 'abc', timestamp: 'now'},
      },
      outboundService: services,
    },
  ],
}));
const db = await mf.getD1Database('DB', 'songreel-staging');
const kv = await mf.getKVNamespace('BLOBS', 'songreel-staging');
const statements = sql => `${sql.replace(/--.*$/gm, '')};`.match(/\s*CREATE TRIGGER[\s\S]*?END;|[^;]+;/g)?.map(s => s.trim()).filter(s => !/^;*$/.test(s)) ?? [];
const liveDb = await mf.getD1Database('DB', 'songreel-poc');
const liveKv = await mf.getKVNamespace('BLOBS', 'songreel-poc');
for (const d of [db, liveDb]) for (const f of readdirSync('migrations').sort()) for (const s of statements(readFileSync(`migrations/${f}`, 'utf8'))) await d.prepare(s).run();

const add = async (id, f = {}) => {
  const o = {id, created_at: Date.now(), updated_at: Date.now(), stage: 'ready', writer: 'sol', answers: '{"occ":"tet"}', brief: '{"name":"Lan","sender":"Mai","dedication":""}', lyrics: '{"title":"T","sections":[]}', title: 'T',
    takes: `[{"audioUrl":"/api/media/audio/${id}/0","coverUrl":null},{"audioUrl":"/api/media/audio/${id}/1","coverUrl":null}]`, owner_token: `tok${id}`, email_status: 'skipped', ...f};
  await db.prepare(`INSERT INTO orders (${Object.keys(o).join(',')}) VALUES (${Object.keys(o).map(() => '?').join(',')})`).bind(...Object.values(o)).run();
};
const ns = await mf.getDurableObjectNamespace('WATCH', 'solsongs-watchdog');
const dog = ns.get(ns.idFromName('v1'));
const MIN = 60_000;
// 12:00 gio VN hom nay: xa gio tao bai thu
let now = new Date().setUTCHours(5, 0, 0, 0);
const tick = async (min = 1) => {
  now += min * MIN;
  const n = chat.length;
  await dog.tick('v1', now);
  return chat.slice(n).join('\n---\n');
};

const BASE = {send: {bad: true, warn: true, ok: true, version: true, probe: true}, loud: {bad: true, warn: false, ok: false, version: false, probe: false}, remindBad: 6, remindWarn: 24, pulse: 0, daily: false, dailyAt: 8, quiet: false, quietFrom: 22, quietTo: 7, walletLow: 30, walletEmpty: 5, probe: true, probeAt: 7};
const setup = (o = {}) => kv.put('health/settings', JSON.stringify({settings: {...BASE, ...o, send: {...BASE.send, ...o.send}, loud: {...BASE.loud, ...o.loud}}, saved: {by: 'Dung', at: 1}}));
await setup();

// ── Lan dau ──
await add('song00000001', {share_code: 'abc123', unlocked_at: Date.now(), pick: '0', chosen: 0});
await kv.put('audio/song00000001/0', new Uint8Array(300_000), {metadata: {contentType: 'audio/mpeg'}});
let m = await tick();
ok('ban moi phai thay 2 lan moi tinh', !m.includes('theo dõi'), m);
m = await tick();
ok('bat dau theo doi, tat ca dat', /Bắt đầu theo dõi v1\.solsong\.ai/.test(m) && /✅ Kiểm tra: 24\/24/.test(m), m);
ok('yen thi khong nhan', (await tick(31)) === '' && (await tick(400)) === '');
ok('khong gui thu nao khi thu Gmail', mails === 0);

const shown = async () => {
  const b = await kv.get('health/board', 'json');
  return {...b, all: Object.fromEntries(b.groups.flatMap(g => g.items).map(i => [i.key, i]))};
};
let b = await shown();
ok('bang trong admin du 25 muc', Object.keys(b.all).length === 25 && b.groups.length === 5 && b.all.wallet.note === 'còn $80.50' && b.all.probe.state === 'wait', b);
ok('ghi moc bat dau', b.events.length === 1 && b.events[0].title === 'Bắt đầu theo dõi');

// ── Tam dung thanh toan: khong bao loi, ghi chu ro ──
w.paused = true;
ok('tam dung thanh toan khong bao', (await tick(6)) === '' && (await tick(6)) === '');
b = await shown();
ok('admin ghi ro dang tam dung', b.all.pay.state === 'ok' && b.all.pay.note.startsWith('đang tạm dừng'), b.all.pay);
w.paused = false;
await tick(6);

// ── Loi 1 lan bo qua, 2 lan moi bao, het thi bao on ──
w.siteDown = true;
ok('loi lan dau chua bao', (await tick(6)) === '');
b = await shown();
ok('admin hien dang thu lai', b.all.home.state === 'retry' && b.events.length === 1, b.all.home);
w.siteDown = false;
ok('loi thoang qua khong bao gi ca', (await tick(3)) === '' && (await tick(6)) === '');
w.siteDown = true;
await tick(6);
m = await tick(3);
ok('web sap thi bao', m.startsWith('🔴 v1.solsong.ai: khách không vào được trang\n') && m.includes('• Lỗi theo: ') && m.includes('Trang chủ: trả về 522') && m.includes('Đăng nhập') && m.includes('Xem Cloudflare có sự cố không') && !m.includes('Vẫn chạy'), m);
b = await shown();
ok('admin hien loi', b.all.home.state === 'bad' && b.all.home.since < b.at && b.events.some(e => e.title === 'Lỗi: Trang chủ'), b.all.home);
ok('khong nhac lai lien tuc', (await tick(6)) === '' && (await tick(31)) === '');
m = await tick(361);
ok('6 gio nhac lai', m.includes('🔴') && /Phát hiện lúc \d\d:\d\d.*, đã 7 giờ/.test(m), m);
w.siteDown = false;
m = await tick(6);
b = await shown();
ok('nhac lai khong ghi trung dien bien', b.all.home.state === 'ok' && b.events.filter(e => e.title === 'Lỗi: Trang chủ').length === 1 && b.events[0].title.startsWith('Đã ổn'), b.events);
ok('bao da on', m.includes('🟢') && m.includes('Trang chủ (sau'), m);
w.js = 'text/html';
await tick(6);
ok('trang trang', (await tick(3)).includes('trang trắng'));
w.js = 'text/javascript';
await tick(6);

// ── Key ──
await tick(31);
gmailOk = false;
await tick(31);
m = await tick(3);
ok('Gmail hong ghi ma cua Google', m.includes('mã Google 5.7.8') && !m.includes('box@test.vn'), m);
ok('Gmail hong', m.includes('Gmail từ chối đăng nhập (535)') && m.includes('khách không nhận được email') && m.includes('npm run key -- SMTP_GMAIL_APP_PASSWORD v1') && m.includes('Vẫn chạy: nghe bài, thanh toán'), m);
gmailOk = true;
ok('Gmail on lai', (await tick(31)).includes('Gửi email (Gmail) (sau'));
w.wallet = '12.4';
m = await tick(31);
ok('vi sap het: bao vang ngay', m.includes('🟡') && m.includes('còn $12.40, nên nạp thêm'), m);
ok('admin hien vi vang', (await shown()).all.wallet.state === 'warn');
ok('vang thi khong nhac lai trong ngay', (await tick(400)) === '');
w.wallet = '0.31';
m = await tick(31);
ok('vi can: bao do ngay', m.includes('🔴') && m.includes('còn $0.31'), m);
w.wallet = '80';
ok('nap xong', (await tick(31)).includes('🟢'));
w.llm = 502;
await tick(31);
m = await tick(3);
ok('chi RunningHub LLM sap: bao vang', m.includes('🟡') && !m.includes('🔴') && m.includes('OpenAI vẫn chạy nhưng đang không có dự phòng'), m);
w.llm = 200;
await tick(31);
w.openai = 429;
m = await tick(31);
ok('chi OpenAI sap: bao vang, noi ro da sang RunningHub', m.includes('🟡') && !m.includes('🔴') && m.includes('hết tiền trong ví, bài mới đang tự chuyển sang RunningHub'), m);
w.openai = 200;
await tick(31);
const empty = w.openaiErr;
w.openaiErr = {message: 'Rate limit reached for requests', type: 'requests'};
w.openai = 429;
await tick(31);
m = await tick(3);
ok('qua tai that thi khong bao het tien', m.includes('quá tải, bài mới đang tự chuyển sang RunningHub') && !m.includes('hết tiền'), m);
w.openaiErr = empty;
w.openai = 200;
await tick(31);
w.openai = 429;
w.llm = 502;
const red = await tick(31);
ok('LLM hong ca hai: mot tin, du nguyen nhan, anh huong, viec can lam', red.startsWith('🔴 v1.solsong.ai: khách không tạo được bài mới\n') && red.includes('• Ví OpenAI hết tiền') && red.includes('• RunningHub LLM: lỗi máy chủ (502)') && red.split('không chạy').length === 2
  && /\d+ đơn đang chạy, \d+ đơn hỏng/.test(red) && red.includes('1. Nạp ví OpenAI') && red.includes('2. Nhắn RunningHub') && !red.includes('---'), red);
const sent = calls.filter(c => c.method === 'sendMessage').at(-1).b;
ok('chu dam dung cho', sent.entities.map(e => sent.text.slice(e.offset, e.offset + e.length)).join('|') === '🔴 v1.solsong.ai: khách không tạo được bài mới|Nguyên nhân|Ảnh hưởng|Cần làm', sent.entities);
ok('nut nap tien, trang tinh trang, nhan viec', JSON.stringify(sent.reply_markup.inline_keyboard.flat().map(x => x.url ?? x.callback_data)) === JSON.stringify(['https://platform.openai.com/settings/organization/billing/', 'https://v1.solsong.ai/admin#system', 'take:v1']), sent.reply_markup);
ok('khong bao lai lan nua', (await tick(3)) === '');
ok('khong lo loi goc', !chat.join().includes('SECRET_STORY'));
w.openai = w.llm = 200;
await tick(31);
w.modalHtml = true;
await tick(361);
ok('Modal bi go', (await tick(3)).includes('không thấy app trên Modal (404)'));
w.modalHtml = false;
await tick(31);

// ── Don ──
await add('bad000000001', {stage: 'failed', error: 'Insufficient balance. SECRET_STORY'});
await add('bad000000002', {stage: 'failed', error: 'did not pass the content security audit'});
await add('slow00000001', {stage: 'lyrics', created_at: Date.now() - 40 * MIN, busy_until: Date.now() + 9e6});
await add('mail00000001', {email_status: 'failed', owner_email: 'khach@x.vn'});
m = await tick(31);
ok('don hong, ket, email', m.includes('1 đơn hết tiền trong ví') && !m.includes('từ chối') && m.includes('1 đơn chạy quá 30 phút') && m.includes('1 khách trong 7 ngày'), m);
ok('khong lo email khach', !chat.join().includes('khach@') && !chat.join().includes('SECRET_STORY'));
await db.prepare("DELETE FROM orders WHERE id != 'song00000001'").run();
await tick(31);

// ── Ban moi, doi key ──
w.version = 'ver-2';
w.tag = 'abc1234 Dung: sua trang chu';
await tick();
m = await tick();
ok('bao ai deploy gi', m.includes('🚀 v1.solsong.ai vừa lên bản mới: abc1234 Dung: sua trang chu') && m.includes('✅ Kiểm tra: 24/24'), m);
const item = (sha, kind, title, points = []) => ({sha, kind, title, points});
const notes = {sha: 'new1111', repo: 'https://github.com/a/b', items: [item('new1111', 'fix', 'Sửa một lỗi', ['Điểm sửa']), item('mid1111', 'new', 'Tính năng lớn', ['Một', 'Hai', 'Ba', 'Bốn', 'Năm', 'Sáu']), item('abc1234', 'new', 'Đã báo lần trước')]};
await kv.put('release/notes', JSON.stringify(notes));
w.version = 'ver-2b';
w.tag = 'new1111 Dung: Merge pull request 9';
await tick();
m = await tick();
ok('ban moi: ke tung thay doi, moi truoc sua sau', m.startsWith('🚀 v1.solsong.ai vừa lên bản mới\nDung đưa lên\n\n✨ Mới: Tính năng lớn\n• Một\n') && m.includes('• Năm\n… và 1 điểm khác\n\n🔧 Sửa: Sửa một lỗi\n• Điểm sửa\n\n✅ Kiểm tra: 24/24') && !m.includes('Đã báo lần trước'), m);
const rel = calls.filter(c => c.method === 'sendMessage').at(-1).b;
ok('ban moi: chu dam, nut xem code, khong nut nhan viec', rel.entities.length === 3 && rel.reply_markup.inline_keyboard.flat().map(x => x.url).join() === 'https://github.com/a/b/compare/abc1234...new1111', rel);
w.version = 'ver-2c';
w.tag = 'abc1234 Dung: sua trang chu';
await tick();
m = await tick();
ok('quay ve ban cu: chi bao ten ban', m.includes('vừa lên bản mới: abc1234 Dung') && !m.includes('Tính năng lớn'), m);
await kv.put('release/notes', JSON.stringify({...notes, sha: 'big1111', items: [...Array.from({length: 25}, (_, i) => item(`big${i ? 2000 + i : 1111}`, 'new', `Thay đổi ${i} ${'x'.repeat(120)}`, Array(5).fill('y'.repeat(200)))), item('abc1234', 'new', 'cu')]}));
w.version = 'ver-2d';
w.tag = 'big1111 Dung: Merge';
await tick();
m = await tick();
ok('qua nhieu thay doi: vua mot tin, van con ket qua kiem tra', m.length < 3500 && /… và \d+ thay đổi khác/.test(m) && m.includes('✅ Kiểm tra: 24/24'), m.length);
w.version = 'ver-2e';
w.tag = 'abc1234 Dung: sua trang chu';
await tick();
await tick();
ok('doc PR: muc Co gi, bo dinh dang', JSON.stringify(points('## Vì sao\n\n- bo qua\n\n## Có gì\n\n- **Nút** `x` [link](http://a)\n  - con\n- Hai\n\n## Đã kiểm tra\n\n- test')) === '["Nút x link","Hai"]' && JSON.stringify(points('Mo ta\r\n\r\n- A\r\n\r\n**Deploying**\r\n- B')) === '["A"]');
ok('doc PR: ten', JSON.stringify([title('feat(admin): nút mới'), title('Merge main into v1')]) === '[{"kind":"new","title":"Nút mới"},{"kind":"other","title":"Merge main into v1"}]');
w.version = 'ver-3';
w.tag = '';
gmailOk = false;
await tick();
m = await tick();
ok('doi key hong bao ngay', m.includes('🔑') && m.includes('Kiểm tra: 23/24') && m.includes('🔴 Gửi email (Gmail)'), m);
gmailOk = true;
ok('sua key xong bao on', (await tick(31)).includes('🟢'));
w.rpcDown = true;
await tick(6);
ok('worker chet', (await tick(3)).includes('worker không trả lời'));
w.rpcDown = false;
await tick(31);

// ── Bai hat thu ──
now = new Date(now).setUTCHours(24, 0, 0, 0);
await tick();
const probe = async () => (await db.prepare("SELECT * FROM orders WHERE owner_email = 'watchdog@solsong.invalid'").all()).results;
let [p] = await probe();
ok('tao don thu', p?.stage === 'lyrics' && JSON.parse(p.answers).email === 'box@test.vn' && !!JSON.parse(p.answers).you, p);
ok('dang chay thi im', (await tick()) === '' && (await probe()).length === 1);
await db.prepare("UPDATE orders SET stage = 'ready', lyrics = '{}', ready_at = created_at + 192000, email_status = 'sent' WHERE id = ?").bind(p.id).run();
await kv.put(`audio/${p.id}/0`, new Uint8Array(300_000));
m = await tick();
ok('bai thu xong', m.includes('🎵') && m.includes('3 phút 12 giây'), m);
b = await shown();
ok('admin hien bai thu', b.all.probe.state === 'ok' && b.all.probe.note === 'xong sau 3 phút 12 giây' && b.events.some(e => e.title.includes('abc1234')), b.all.probe);
ok('don dep sach', (await probe()).length === 0 && !(await kv.get(`audio/${p.id}/0`)) && !!(await kv.get('audio/song00000001/0')));
ok('moi ngay 1 bai', (await tick(60)) !== undefined && (await probe()).length === 0);
now = new Date(now).setUTCHours(24, 0, 0, 0);
await tick();
[p] = await probe();
await db.prepare("UPDATE orders SET stage = 'failed', error = 'RunningHub LLM 403' WHERE id = ?").bind(p.id).run();
m = await tick();
ok('bai thu hong', m.includes('🔴') && m.includes('hỏng ở bước “Viết lời”, bị chặn (403)') && (await probe()).length === 0, m);
w.version = 'ver-4';
await tick();
await tick();
await tick();
ok('ban moi thi thu lai bai hong', (await probe()).length === 1);
await tick(35);
ok('bai thu qua gio', chat.some(x => x.includes('quá 30 phút chưa xong')) && (await probe()).length === 0);
w.wallet = '0.1';
now = new Date(now).setUTCHours(23, 40, 0, 0);
await tick(31);
await tick(1);
ok('vi can thi khong tao bai thu', (await probe()).length === 0);

// ── Lenh va nut trong nhom Telegram ──
const site = await mf.getWorker('solsongs-watchdog');
const update = async (u, secret = HOOK_SECRET, path = '/telegram') => {
  const n = calls.length;
  const res = await site.fetch(`https://dog.test${path}`, {method: 'POST', headers: {'X-Telegram-Bot-Api-Secret-Token': secret}, body: JSON.stringify(u)});
  return {status: res.status, calls: calls.slice(n)};
};
const say = (text, id = -500) => update({message: {text, chat: {id}, from: {first_name: 'Quân'}}});
const press = (msg, id = -500, data = 'take:v1') => update({callback_query: {id: 'q', data, from: {first_name: 'Quân'}, message: {message_id: msg, chat: {id}, text: 'noi dung cu', entities: [{type: 'bold', offset: 0, length: 3}], reply_markup: {inline_keyboard: [[{text: 'a', url: 'https://a.b'}], [{text: 'b', callback_data: 'take:v1'}]]}}}});
const last = () => calls.filter(c => c.method === 'sendMessage').at(-1).b;
let u = await say('/tinhtrang@solsong_bot');
ok('/tinhtrang', u.status === 200 && u.calls[0].b.text.includes('2 lỗi, 0 cần để ý') && u.calls[0].b.text.includes('🔴 Ví RunningHub: còn $0.10'), u.calls);
ok('/sodu', (await say('/sodu')).calls[0].b.text.includes('ví RunningHub còn $0.10'));
ok('nhom la, chat rieng: im lang', (await say('/tinhtrang', -999)).calls.length === 0 && (await say('/kiemtra', 42)).calls.length === 0 && (await press(1, -999)).calls.length === 0);
ok('sai ma bi mat: 404', (await update({message: {text: '/sodu', chat: {id: -500}}}, 'x'.repeat(64))).status === 404 && (await update({}, HOOK_SECRET, '/')).status === 404 && (await site.fetch('https://dog.test/telegram')).status === 404);
ok('tin thuong, lenh la: khong tra loi', (await say('chao')).calls.length === 0 && (await say('/deploy')).calls.length === 0 && (await update({callback_query: {id: 'q', data: 'take:constructor', from: {}, message: {message_id: 1, chat: {id: -500}}}})).status === 200);
const redId = chat.findLastIndex(x => x.includes('\nNguyên nhân\n') && x.includes('Ví RunningHub: còn $0.10')) + 1;
ok('tin do co chuong va nut', calls.some(c => c.b.text === chat[redId - 1] && c.b.disable_notification === false && c.b.reply_markup.inline_keyboard.flat().at(-1).callback_data === 'take:v1'));
u = await press(redId);
ok('nhan viec', u.calls.find(c => c.method === 'answerCallbackQuery').b.text.startsWith('Đã ghi nhận') && u.calls.find(c => c.method === 'editMessageText').b.text === 'noi dung cu\n\n👤 Quân đang xử lý', u.calls);
ok('nhan viec: giu chu dam va nut mo trang', (({b}) => b.entities.length === 1 && JSON.stringify(b.reply_markup.inline_keyboard) === '[[{"text":"a","url":"https://a.b"}]]')(u.calls.find(c => c.method === 'editMessageText')));
ok('bam lan hai', (await press(redId)).calls.some(c => c.b.text === 'Quân đang xử lý rồi.'));
ok('bam tin cu', (await press(1)).calls.some(c => c.b.text?.startsWith('Lỗi này đã hết')));
ok('co nguoi nhan thi khong nhac lai', !(await tick(400)).includes('Ví RunningHub') && !(await tick(400)).includes('Ví RunningHub'));
b = await shown();
ok('admin hien ai dang xu ly', b.all.wallet.by === 'Quân' && b.events.some(e => e.title === 'Quân nhận xử lý'), b.all.wallet);
ok('/tinhtrang hien nguoi xu ly', (await say('/tinhtrang')).calls[0].b.text.includes('Quân đang xử lý'));
u = await say('/kiemtra');
ok('/kiemtra nhan lenh', u.calls[0].b.text.includes('đang kiểm tra toàn bộ'));
ok('/kiemtra lien tiep bi chan', (await say('/kiemtra')).calls[0].b.text.includes('vừa kiểm tra xong'));
m = await tick(1);
ok('/kiemtra tra ket qua, khong chuong', m.includes('2 lỗi, 0 cần để ý') && last().disable_notification === true && !last().reply_markup, m);
ok('khong hoi thi khong tra', (await tick(1)) === '');
ok('/donloi khi khong co gi', (await say('/donloi')).calls[0].b.text.includes('không có đơn hỏng'));
await add('bad000000009', {stage: 'failed', error: 'Insufficient balance. SECRET_STORY', owner_email: 'khach@x.vn', replaced_by: 'x'});
await add('slow00000009', {stage: 'producer', created_at: Date.now() - 40 * MIN, busy_until: Date.now() + 9e6});
await add('mail00000009', {email_status: 'failed', email_error: 'SMTP rejected command (535)', ready_at: Date.now() + 120_000, cost_usd: 0.1});
await add('old000000009', {stage: 'failed', error: 'x', created_at: Date.now() - 3 * 864e5, updated_at: Date.now() - 3 * 864e5});
await add('prob00000009', {stage: 'failed', error: 'x', owner_email: 'watchdog@solsong.invalid'});
let t = (await say('/donloi')).calls[0].b.text;
ok('/donloi', t.includes('3 đơn cần xem') && t.includes('hết tiền trong ví') && t.includes('khách đã tạo lại') && t.includes('🟡 Kẹt · tạo nhạc') && t.includes('https://v1.solsong.ai/admin#orders/mail00000009') && !/old0|prob0|SECRET_STORY|khach@/.test(t), t);
await db.prepare("INSERT INTO payment_attempts (payment_id, order_id, provider, environment, tmn_code, txn_ref, idempotency_key, amount_vnd, chosen, status, created_at, expires_at, paid_at) VALUES ('p1','mail00000009','vnpay','test','FAKE','r1','r1',248000,0,'PAID',?1,?1,?1)").bind(Date.now()).run();
t = (await say('/homnay')).calls[0].b.text;
ok('/homnay', /hỏng 1,/.test(t) && t.includes('Đơn trả tiền: 1 · 248.000₫ (thanh toán giả lập)') && t.includes('$0.10') && /trung bình: 2 phút 0 giây/.test(t), t);
t = (await say('/banmoi')).calls[0].b.text;
ok('/khacnhau khi chua co bang', (await say('/khacnhau')).calls[0].b.text.startsWith('Chưa có bảng'));
await kv.put('report/v1-khac-ban-chinh-abc/index.html', '<meta name="sha" content="cur1111"><p>Cập nhật 24/12/2026. x</p><table><thead><tr><th>#</th></tr></thead><tr class="g"><th colspan="5"><span>Khách thấy</span></th></tr><tr><td class="n">1</td><th scope="row">Video A &amp; B</th><td class="no">✕ Không có</td><td class="v">Có <b>mới</b></td><td>luu y</td></tr></table>');
await kv.put('release/notes', JSON.stringify({sha: 'cur1111', repo: '', items: [item('cur1111', 'new', 'Moi nhat'), item('old1111', 'new', 'Cu')], mainOnly: []}));
ok('/khacnhau', (await say('/khacnhau')).calls[0].b.text === '🔀 v1 khác bản chính ở 1 mục (bảng cập nhật 24/12/2026)\n\n— Khách thấy —\n\n▪️ Video A & B\nBản chính: không có\nv1: Có mới\n\nXem cả bảng: https://v1.solsong.ai/bao-cao/v1-khac-ban-chinh-abc/', (await say('/khacnhau')).calls[0].b.text);
await kv.put('release/notes', JSON.stringify({sha: 'aft1111', repo: '', items: [item('aft1111', 'new', 'Lên sau bảng'), item('cur1111', 'new', 'Moi nhat')], mainOnly: [item('mai1111', 'fix', 'Sửa trên main')]}));
const late = (await say('/khacnhau')).calls[0].b.text;
ok('/khacnhau canh bao bang cu', late.includes('bảng có thể chưa ghi:\n• Lên sau bảng\n\n⚠️ Bản chính có mà v1 chưa nhận:\n• Sửa trên main\n') && !late.includes('Moi nhat'), late);
await kv.delete('release/notes');
ok('/khacnhau khong biet ban nao thi noi ro', (await say('/khacnhau')).calls[0].b.text.includes('⚠️ Không rõ bảng khớp'));
ok('/khacnhau nhom la: im lang', (await say('/khacnhau', 42)).calls.length === 0);
ok('/banmoi', t.includes('đang chạy: abc1234 Dung: sua trang chu') && t.includes('Đổi key hoặc cấu hình lần cuối lúc') && t.includes('11:38'), t);
w.tag = 'def5678 Quan: ban khac';
ok('/banmoi co ten ban', (await say('/banmoi')).calls[0].b.text.includes('def5678 Quan: ban khac\nLên lúc'));
w.tag = '';
w.rpcDown = true;
ok('web chet: lenh van tra loi', (await say('/homnay')).calls[0].b.text.includes('web không trả lời'));
w.rpcDown = false;
ok('nhom la khong hoi duoc so lieu', (await say('/homnay', -999)).calls.length === 0);
ok('tu dang ky bang lenh mot lan', calls.filter(c => c.method === 'setMyCommands').length === 1 && calls.find(c => c.method === 'setMyCommands').b.commands.length === 9);
await db.prepare("DELETE FROM payment_attempts").run();
await db.prepare("DELETE FROM orders WHERE id LIKE '%00000009'").run();
w.moved = true;
w.forum = true;
w.wallet = '90';
m = await tick(31);
ok('nhom doi ma, chia chu de', m.includes('🟢') && last().chat_id === -100999 && last().message_thread_id === 77, last());
ok('nhom moi dung duoc lenh, ma cu het', (await say('/sodu', -100999)).calls.length === 1 && (await dog.command('v1', -500, 'sodu')) === null);
w.wallet = '0.1';
await tick(31);
w.version = 'ver-5';
await tick();
ok('ban moi co loi thi co chuong va nut', (await tick()).includes('23/24') && last().disable_notification === false && !!last().reply_markup, last());
ok('token chi nam trong dia chi goi', calls.every(c => c.bot === `bot${TOKEN}` && !JSON.stringify(c.b).includes(TOKEN)));

// ── Telegram hong thi giu tin lai ──
w.hook = 500;
w.wallet = '90';
ok('Telegram loi', (await tick(31)) === '');
w.hook = 200;
ok('gui bu tin', (await tick()).includes('🟢'));

// ── Cai dat trong admin ──
const at = (h, m = 0) => { const d = 864e5, v = 7 * 36e5; let x = Math.floor((now + v) / d) * d - v + h * 36e5 + m * MIN; if (x <= now) x += d; now = x; return tick(0); };
ok('bang co ten nhom, ten bot; chua la admin thi khong co link', JSON.stringify((await shown()).bot) === JSON.stringify({ok: true, group: 'Solsong Alert', name: 'solsong_bot'}), (await shown()).bot);
w.boss = true;
await tick(11);
ok('bot la admin: co link phai duyet', (await shown()).bot.link === 'https://t.me/+moi-100999' && calls.some(c => c.method === 'createChatInviteLink' && c.b.creates_join_request === true), (await shown()).bot);
const links = () => calls.filter(c => c.method === 'createChatInviteLink').length;
let made = links();
await tick(1441);
ok('khong tao link moi moi ngay', links() === made);
await update({message: {chat: {id: -999}, migrate_to_chat_id: -1}});
await update({message: {chat: {id: -100999}, migrate_to_chat_id: -100777}});
await tick();
ok('nhom len nhom lon: doi ma va link', (await shown()).bot.link === 'https://t.me/+moi-100777' && (await say('/sodu', -100777)).calls.length === 1 && (await say('/sodu', -100999)).calls.length === 0, (await shown()).bot);
await update({message: {chat: {id: -100777}, migrate_to_chat_id: -100999}});
await setup({probe: false});
await tick();
await tick(31);
b = await shown();
ok('tat bai thu: bang noi ro', b.all.probe.note === 'đã tắt trong cài đặt bot' && b.groups.at(-1).every === 'đang tắt', b.all.probe);
await at(7, 1);
await tick();
ok('tat bai thu: khong tao don', (await probe()).length === 0);
await tick(60);
await setup({probe: false, walletLow: 100});
m = await tick();
ok('doi nguong vi: kiem tra lai ngay', m.includes('🟡') && m.includes('còn $90.00, nên nạp thêm'), m);
await setup({probe: false});
ok('ha nguong: het canh bao', (await tick()).includes('🟢'));

await setup({probe: false, send: {warn: false, ok: false, version: false}});
w.wallet = '20';
ok('tat tin vang: im', (await tick(31)) === '' && (await shown()).all.wallet.state === 'warn');
w.version = 'ver-6';
await tick();
ok('tat tin ban moi: im', (await tick()) === '' && (await shown()).events.some(e => e.at === now && e.title.startsWith('Vừa đổi key')));
w.wallet = '1';
m = await tick(31);
ok('tin loi van gui, co chuong', m.includes('🔴') && last().disable_notification === false, m);
w.version = 'ver-7';
await tick();
m = await tick();
ok('ban moi dang loi thi van gui', m.includes('🔑') && m.includes('🔴'), m);
w.wallet = '90';
ok('tat tin da on: im', (await tick(31)) === '');
await setup({probe: false, send: {warn: false}});
w.wallet = '20';
await tick(31);
w.wallet = '90';
ok('khong bao vang thi khong bao het vang', (await tick(31)) === '');

await setup({probe: false, remindBad: 1, loud: {ok: true}});
await at(12);
w.wallet = '1';
await tick(31);
ok('nhac lai moi 1 gio', (await tick(31)) === '' && (await tick(31)).includes('🔴'));
await setup({probe: false, remindBad: 0, loud: {ok: true}});
ok('khong nhac', (await tick(600)) === '' && (await tick(600)) === '');
w.wallet = '90';
ok('bat chuong tin da on', (await tick(31)).includes('🟢') && last().disable_notification === false);

await setup({probe: false, quiet: true});
await at(23);
w.wallet = '1';
m = await tick(31);
ok('gio yen: tin loi khong chuong', m.includes('🔴') && last().disable_notification === true && !!last().reply_markup, m);
ok('trong gio yen khong keu lai', (await tick(120)) === '');
m = await at(7);
ok('het gio yen thi keu lai', m.includes('🔴') && last().disable_notification === false, m);
ok('chi keu lai mot lan', (await tick(5)) === '');
w.wallet = '90';
await tick(31);
await at(23, 30);
w.wallet = '1';
await tick(31);
await press(chat.length, -100999);
ok('co nguoi nhan thi sang khong keu', !(await at(7)).includes('🔴') && !(await tick(5)).includes('🔴'));

await setup({probe: false, daily: true, dailyAt: 9});
await add('hqua00000001', {created_at: Date.now() - 864e5, ready_at: Date.now() - 864e5 + 200_000, owner_email: 'khach@x.vn'});
await add('nay000000001', {stage: 'failed', error: 'SECRET_STORY', owner_email: 'khach@x.vn'});
await at(8, 30);
m = await at(9);
ok('ban tin hang ngay', m.includes('☀️ v1.solsong.ai, bản tin ') && m.includes('22/24 mục đạt') && m.includes('🔴 Ví RunningHub: còn $1.00') && m.includes('Quân đang xử lý') && m.includes('Hôm qua: 1 bài (xong 1, hỏng 0), trung bình 3 phút 20 giây') && m.includes('Đơn cần xem: 1, gõ /donloi') && last().disable_notification === true, m);
ok('ban tin mot ngay mot lan', !(await tick(1)).includes('☀️') && !(await tick(40)).includes('☀️'));
await setup({probe: false, daily: true, dailyAt: 9});
w.rpcDown = true;
ok('web chet van co ban tin', (await at(9)).includes('Hôm qua: chưa đọc được số liệu'));
w.rpcDown = false;
await setup({probe: false, pulse: 1, daily: true, dailyAt: 9});
m = await at(13);
ok('tin moi gio', m.includes('🔴 v1.solsong.ai lúc 13:00 · 22/24 mục đạt') && m.includes('🔴 Ví RunningHub') && m.includes('Hôm nay: ') && last().disable_notification === true && !m.includes('☀️'), m);
ok('moi gio mot tin', !(await tick(1)).includes('lúc 13:00') && !(await tick(40)).includes('lúc 13:00') && (await tick(20)).includes('lúc 14:00'));
m = await at(9);
ok('trung gio ban tin ngay: chi mot tin', m.includes('☀️') && !m.includes('lúc 9:00') && !(await tick(5)).includes('lúc 9:00'), m);
await setup({probe: false, pulse: 6});
await at(17);
ok('chu ky 6 gio', !(await tick(10)).includes('lúc 17:00') && (await at(18)).includes('lúc 18:00'));
await setup({probe: false});
await at(9, 5);
ok('tat ban tin', !chat.at(-1).includes('☀️'));
await tick(31);

await kv.put('health/test', JSON.stringify({at: 5, by: 'Dũng'}));
m = await tick();
ok('tin thu', m.includes('🔔 Tin thử từ trang quản trị (Dũng)') && last().disable_notification === false, m);
ok('tin thu chi gui mot lan', !(await tick()).includes('🔔'));
await setup({probe: true, probeAt: 15});
await at(14);
ok('doi gio bai thu: chua toi gio', (await probe()).length === 0);
w.wallet = '90';
await tick(31);
await at(15);
ok('doi gio bai thu: dung gio moi', (await probe()).length === 1);

// ── Web dung mot video vi vi thieu tien: bao do trong 1 phut, khong doi du 30 phut ──
await setup({probe: false});
w.wallet = '90';
await tick(31);
await tick(31);
w.wallet = '9';
ok('chua toi gio xem vi thi im', !(await tick()).includes('Ví RunningHub'));
await kv.put('health/wallet-short', JSON.stringify({at: Date.now(), need: 14.2}));
m = await tick();
ok('vi thieu cho mot video: bao do ngay', m.includes('🔴') && m.includes('còn $9.00, vừa phải dừng một video bạn hát vì cần khoảng $15') && m.includes('Nạp ví RunningHub') && last().disable_notification === false, m);
ok('khong bao lap', (await tick()) === '' && (await tick(31)) === '');
w.wallet = '40';
m = await tick(31);
ok('nap du thi bao on', m.includes('🟢') && m.includes('Ví RunningHub'), m);
await kv.delete('health/wallet-short');
await add('sing00000001', {owner_email: 'khach@x.vn', sing_video: JSON.stringify({active: false, shoot: {stage: 'failed', failedAt: Date.now(), error: 'SECRET_STORY Your balance is insufficient.', cams: []}})});
await add('sing00000002', {sing_video: JSON.stringify({active: false, shoot: {stage: 'failed', failedAt: Date.now() - 2 * 3600e3, error: 'x', cams: []}})});
m = await tick(31);
ok('video ban hat quay hong: bao do', m.includes('🔴') && m.includes('video bạn hát quay hỏng') && m.includes('1 video, hết tiền trong ví') && !m.includes('SECRET'), m);
await db.prepare("UPDATE orders SET sing_video = json_set(sing_video, '$.shoot.stage', 'ready') WHERE id = 'sing00000001'").run();
ok('quay lai duoc thi bao on', (await tick(31)).includes('🟢'));

// Web tu thu Gmail trong cron; bot doc ket qua do, khong tu dang nhap tu cho cua no
const cron = async () => (await mf.getWorker('songreel-staging')).scheduled({cron: '* * * * *'});
const mailCheck = () => kv.get('health/mail', 'json');
await cron();
let mc = await mailCheck();
ok('cron ghi ket qua Gmail', mc?.v === 'real' && mc.error === null && Date.now() - mc.at < 60_000, mc);
gmailOk = false;
ok('Google chi tu choi bot thi khong bao', (await tick(31)) === '' && (await tick(3)) === '' && (await shown()).all.gmail.state === 'ok');
await cron();
ok('chua toi gio thi cron khong thu lai', (await mailCheck()).at === mc.at);
await kv.put('health/mail', JSON.stringify({...mc, at: Date.now() - 16 * MIN}));
await cron();
mc = await mailCheck();
ok('cron thay Gmail hong', mc.error?.includes('(535)') && !mc.error.includes('box@test.vn'), mc);
gmailOk = true;
await tick(31);
m = await tick(3);
ok('web khong gui duoc thi bao du bot dang nhap duoc', m.includes('Gmail từ chối đăng nhập (535)') && m.includes('mã Google 5.7.8'), m);
await kv.put('health/mail', JSON.stringify({...mc, at: Date.now() - 6 * MIN}));
await cron();
ok('cron thay Gmail on lai', (await mailCheck()).error === null && (await tick(31)).includes('Gửi email (Gmail) (sau'));
// Vua deploy, cron chua kip thu: bot khong tu dang nhap (de bao nham), hai phut sau xem lai
gmailOk = false;
await kv.put('health/mail', JSON.stringify({v: 'cu', at: Date.now(), error: null}));
w.version = 'ver-mail';
await tick();
m = await tick();
ok('vua deploy: chua co ket qua moi thi khong bao do', !m.includes("Gửi email (Gmail)") && (await shown()).all.gmail.note === 'đang chờ web thử lại trên bản mới', m);
await cron();
mc = await mailCheck();
m = await tick(3);
ok('hai phut sau doc ket qua cua ban moi', mc.v === 'real' && !!mc.error && (await shown()).all.gmail.state === 'retry', m);
ok('ban moi hong that thi van bao', (await tick(3)).includes('Gmail từ chối đăng nhập (535)'));
await kv.put('health/mail', JSON.stringify({...mc, v: 'cu', at: Date.now()}));
ok('ban cu dang hong: giu loi, khong bao on nham', !(await tick(31)).includes('🟢') && (await shown()).all.gmail.state === 'bad');
gmailOk = true;
await kv.put('health/mail', JSON.stringify({v: 'real', at: Date.now() - 21 * MIN, error: null}));
ok('het han thi bot tu thu', (await tick(31)).includes('🟢'));
await kv.delete('health/mail');
ok('cron khong gui thu nao', mails === 0);

// ── VNPAY that ──
const liveCheck = async (...g) => Object.fromEntries((await (await (await mf.getWorker('shim')).fetch(`http://x/${g.join()}`)).json()).map(c => [c.key, c]));
ok('ban thu gia lap: khong goi cong', (await shown()).all.vnpay.note.includes('giả lập'));
ok('cong VNPAY con song', (await liveCheck('data')).vnpay.ok);
w.vnpay = 503;
let v = (await liveCheck('data')).vnpay;
ok('cong VNPAY loi may chu', !v.ok && v.note === 'lỗi máy chủ (503)', v);
w.vnpay = 'mat';
v = (await liveCheck('data')).vnpay;
ok('khong vao duoc cong VNPAY', !v.ok && !v.note.includes('mat ket noi'), v);
w.vnpay = 302;
const lost = async () => (await liveCheck('orders'))['pay-lost'];
const OLD = Date.now() - 20 * MIN;
const pay = async (ref, f = {}) => {
  const o = {payment_id: `p${ref}`, order_id: 'song00000001', provider: 'vnpay', environment: 'test', gateway: 'live', tmn_code: 'LIVE1', txn_ref: ref, idempotency_key: `k${ref}`, amount_vnd: 149000, currency: 'VND', chosen: 0, status: 'EXPIRED', created_at: OLD, expires_at: OLD, ...f};
  await db.prepare(`INSERT INTO payment_attempts (${Object.keys(o).join(',')}) VALUES (${Object.keys(o).map(() => '?').join(',')})`).bind(...Object.values(o)).run();
};
const log = (ref, endpoint, status, code = '00', at = OLD) => db.prepare("INSERT INTO vnpay_logs (log_id, created_at, direction, endpoint, txn_ref, request, http_status) VALUES (?, ?, 'in', ?, ?, ?, ?)")
  .bind(`${ref}${endpoint}${status}`, at, endpoint, ref, `?vnp_ResponseCode=${code}&vnp_TransactionStatus=${code}&vnp_TxnRef=${ref}`, status).run();
await pay('HUY'); await log('HUY', 'return', 303, '24');
await pay('GIA'); await log('GIA', 'return', 400);
await pay('MOI'); await log('MOI', 'return', 303, '00', Date.now() - MIN);
await pay('THU', {gateway: 'sandbox'}); await log('THU', 'return', 303);
await pay('XONG', {status: 'PAID', paid_at: OLD}); await log('XONG', 'return', 303); await log('XONG', 'ipn', 200);
v = await lost();
ok('huy, chu ky sai, vua tra xong, cong thu, da ghi nhan: khong bao', v.ok, v);
await pay('MAT'); await log('MAT', 'return', 303);
await pay('CHAN'); await log('CHAN', 'ipn', 403); await log('CHAN', 'return', 303);
v = await lost();
ok('tra roi ma chua mo khoa: bao ngay, dem theo giao dich', !v.ok && v.now && v.note.startsWith('2 giao dịch'), v);
await db.prepare('DELETE FROM payment_attempts').run();
// ── Theo doi them ban chinh solsong.ai: trang thai, cai dat, so don tach rieng ──
{
  const liveDog = ns.get(ns.idFromName('live'));
  await liveKv.put('health/settings', JSON.stringify({settings: BASE, saved: {by: 'Dung', at: 1}}));
  const t = async (min = 1) => {
    now += min * MIN;
    const n = chat.length;
    await liveDog.tick('live', now);
    return chat.slice(n).join('\n---\n');
  };
  w.wallet = '80.5';
  await t();
  let x = await t();
  ok('live: bat dau theo doi', x.includes('Bắt đầu theo dõi solsong.ai') && !x.includes('v1.solsong.ai') && /✅ Kiểm tra: (\d+)\/\1/.test(x), x);
  const v1Board = await kv.get('health/board');
  w.liveDown = true;
  await t(6);
  x = await t(3);
  ok('live sap: bao do, nut cua live', x.includes('🔴 solsong.ai: khách không vào được trang') && JSON.stringify(last()).includes('https://solsong.ai/admin#system') && JSON.stringify(last()).includes('take:live'), x);
  ok('live sap khong dung toi v1', (await kv.get('health/board')) === v1Board);
  w.liveDown = false;
  ok('live chay lai: bao on', (await t(6)).includes('🟢 solsong.ai đã ổn lại'));
  await liveDb.prepare("INSERT INTO orders (id, created_at, updated_at, stage, writer, answers, brief, error, owner_email) VALUES ('livehong001', ?1, ?1, 'failed', 'sol', '{}', '{}', 'SECRET_STORY 500', 'khach@x.vn')").bind(Date.now()).run();
  const said = async text => { const n = chat.length; await update({message: {text, chat: {id: s0}}}); return chat.slice(n).join('\n'); };
  const s0 = (await liveDog.command('live', -500, 'tinhtrang')) ? -500 : -100999;
  const st = await liveDog.command('live', s0, 'donloi');
  ok('live: don loi cua live, link admin cua live', st.includes('https://solsong.ai/admin#orders/livehong001') && !/SECRET|khach@/.test(st), st);
  ok('v1 khong thay don cua live', !((await dog.command('v1', -500, 'donloi')) ?? (await dog.command('v1', -100999, 'donloi'))).includes('livehong001'));
  ok('bang so sanh chi v1 tra loi', (await liveDog.command('live', s0, 'khacnhau')) === null);
  x = await said('/homnay');
  // ── So du OpenAI uoc tinh: mot vi chung cho hai ban ──
  const spend = (d, key, usd, ago = 0) => d.prepare("INSERT INTO api_spend (day, provider, key_tag, kind, calls, usd, tokens_in, tokens_out) VALUES (?1, 'openai', ?2, 'llm', 1, ?3, 0, 0) ON CONFLICT(day, provider, key_tag, kind) DO UPDATE SET usd = usd + excluded.usd")
    .bind(new Date(Date.now() + 7 * 3600e3 - ago * 86400e3).toISOString().slice(0, 10), key, usd).run();
  const homnay = x;
  await spend(liveDb, 'keylive', 40, 30);
  await spend(db, 'keyv1', 7, 20);
  x = await said('/sodu');
  ok('openai: chua nhap thi nhac nhap', x.includes('chưa nhập số dư') && x.includes('/openai 12.5') && x.includes('ví RunningHub') && x.includes('v1.solsong.ai'), x);
  ok('openai: chua nhap thi khong bao', !(await t(31)).includes('OpenAI'));
  ok('openai: nap khi chua co so du', (await said('/napopenai 50')).includes('Chưa có số dư'));
  for (const bad of ['/openai', '/openai abc', '/openai -5', '/openai 999999', '/openai 1e3']) ok(`openai: tu choi ${bad}`, (await said(bad)).startsWith('Gõ kèm số dư'));
  ok('openai: nap 0 dong', (await said('/napopenai 0')).startsWith('Gõ kèm số đô la'));
  w.noSpend = true;
  x = await said('/openai 20');
  ok('openai: thieu so cua mot ban thi khong ghi', x.includes('Chưa ghi') && x.includes('v1.solsong.ai') && (await said('/sodu')).includes('chưa nhập số dư'), x);
  w.noSpend = false;
  x = await said('/openai@solsong_bot 20,5');
  ok('openai: ghi so du, khong tru chi tieu cu', x.includes('Đã ghi') && x.includes('còn khoảng $20.50') && !x.includes('ngày') && x.split('Đã ghi').length === 2, x);
  await spend(liveDb, 'keylive', 3);
  await spend(db, 'keyv1', 1);
  await spend(db, 'keymoi', 0.5);
  x = await said('/sodu');
  ok('openai: tru ca hai ban va key moi', x.includes('còn khoảng $16.00') && x.includes('đủ khoảng 24 ngày'), x);
  await spend(db, 'keylive', 3);
  ok('openai: cung key cung so thi khong tru hai lan', (await said('/sodu')).includes('còn khoảng $16.00'));
  ok('openai: con du thi khong bao', !(await t(31)).includes('OpenAI'));
  await spend(liveDb, 'keylive', 12);
  x = await t(31);
  ok('openai: sap het thi bao vang mot lan, co nut nap', x.includes('🟡 solsong.ai cần để ý') && x.includes('Ví OpenAI (ước tính): còn khoảng $4.00') && x.includes('/napopenai') && JSON.stringify(last()).includes('platform.openai.com/settings/organization/billing'), x);
  ok('openai: khong nhac lai lien', !(await t(31)).includes('OpenAI'));
  await dog.tick('v1', (now += 31 * MIN));
  ok('openai: v1 khong bao trung', !(await kv.get('health/board')).includes('Ví OpenAI'));
  ok('openai: co trong bang admin cua live', (await liveKv.get('health/board')).includes('Ví OpenAI (ước tính)'));
  w.noSpend = true;
  ok('openai: mot ban khong tra loi thi dung so cu', (await said('/sodu')).includes('còn khoảng $4.00'));
  w.noSpend = false;
  x = await said('/napopenai 50');
  ok('openai: nap thi cong them', x.includes('còn khoảng $54.00'), x);
  x = await t(1);
  ok('openai: nap xong bao on ngay', x.includes('🟢 solsong.ai đã ổn lại') && x.includes('Ví OpenAI'), x);
  await spend(liveDb, 'keylive', 60);
  ok('openai: uoc tinh am', (await said('/sodu')).includes('ước tính đã hết'));
  ok('openai: nhom la khong nhap duoc', (await update({message: {text: '/openai 5', chat: {id: -999}}})).calls.length === 0);
  await said('/openai 100');
  x = homnay;
  ok('hoi trong nhom: live truoc', x.includes('📊 solsong.ai hôm nay') && !x.split('\n')[0].includes('v1'), x);
}

ok('bang khong lo email, loi goc', !/khach@|SECRET_STORY/.test(await kv.get('health/board')));
ok('khong goi ra ngoai', outside.length === 0, outside);
ok('trang web khong mo cua tu kiem tra', (await (await mf.getWorker('songreel-staging')).fetch('https://v1.solsong.ai/api/health')).status === 404);
if (process.argv.includes('--show')) console.log(chat.join('\n\n'));
console.log(`${pass} dat, ${bad.length} hong`);
bad.forEach(b => console.log(' ✗', b));
smtp.close();
await mf.dispose();
process.exit(bad.length ? 1 : 0);
