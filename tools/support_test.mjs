// Kiem tra tro ly ho tro (/api/support) trong Miniflare voi du lieu gia va AI gia. Khong goi ra ngoai, khong ton tien.
//   node tools/support_test.mjs
//   node tools/support_test.mjs --serve   giu server o :8787 (them npm run dev), AI THAT bang key trong .dev.vars. Dang nhap minh@vidu.vn hoac lan@vidu.vn, ma hien ngay tren man hinh
import assert from 'node:assert/strict';
import {execSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readdirSync, readFileSync} from 'node:fs';
import {convertV4MiniflareOptions, Miniflare, Response as R} from 'miniflare';
import {workerModules} from './worker_modules.mjs';

const SERVE = process.argv.includes('--serve');
const OUT = '.wrangler/support-test';
execSync(`npx wrangler deploy --dry-run --outdir ${OUT}`, {stdio: 'pipe'});
const real = SERVE && readFileSync('.dev.vars', 'utf8').match(/^OPENAI_API_KEY\s*=\s*"?([^"\r\n]+)/m)?.[1];
const asked = [];
let answer = {reply: 'ok', button: 'none', card: '', issue: ''};
let down = false;
const mf = new Miniflare(convertV4MiniflareOptions({
  modules: workerModules(OUT), compatibilityDate: '2026-11-01', port: SERVE ? 8787 : 0, d1Databases: {DB: 'support-test'}, kvNamespaces: ['BLOBS'],
  bindings: {REQUIRE_LOGIN: '0', DEV_LOGIN_CODES: '1', APP_ENV: 'staging', APP_BASE_URL: 'https://v1.test', RUNNINGHUB_API_KEY: 'k', OPENAI_API_KEY: real || 'o', PAYMENT_PROVIDER: 'vnpay', PAYMENT_ENABLED: 'true', PAYMENT_MOCK_ENABLED: 'true'},
  serviceBindings: {ASSETS: () => new R('x')},
  async outboundService(q) {
    if (real && q.url === 'https://api.openai.com/v1/chat/completions') return fetch(q.url, {method: 'POST', headers: {'Content-Type': 'application/json', Authorization: q.headers.get('Authorization')}, body: await q.text()}).then(async r => new R(await r.text(), {status: r.status}));
    if (!q.url.endsWith('/chat/completions')) return new R('chan', {status: 599});
    asked.push({to: new URL(q.url).host, body: await q.json()});
    if (down) return R.json({error: {message: 'hong'}}, {status: 500});
    return R.json({choices: [{message: {content: JSON.stringify(answer)}, finish_reason: 'stop'}], usage: {prompt_tokens: 7000, completion_tokens: 100, prompt_tokens_details: {cached_tokens: 6000}}});
  },
}));
const db = await mf.getD1Database('DB');
const statements = sql => `${sql.replace(/--.*$/gm, '')};`.match(/\s*CREATE TRIGGER[\s\S]*?END;|[^;]+;/g)?.map(s => s.trim()).filter(s => !/^;*$/.test(s)) ?? [];
for (const f of readdirSync('migrations').sort()) for (const s of statements(readFileSync(`migrations/${f}`, 'utf8'))) await db.prepare(s).run();
const now = Date.now();
const H = 3600_000;
const ins = (t, o) => db.prepare(`INSERT INTO ${t} (${Object.keys(o).join(',')}) VALUES (${Object.keys(o).map(() => '?').join(',')})`).bind(...Object.values(o)).run();
const order = (id, title, email, o = {}) => ins('orders', {id, title, owner_email: email, created_at: now - 5 * H, updated_at: now, stage: 'ready', writer: 'sol', answers: '{"story":"BIMAT_TRUYEN"}', brief: '{"x":"BIMAT_BRIEF"}', lyrics: '{"t":"BIMAT_LOI"}', owner_token: `t${id}`, share_code: `s${id}`, email_status: 'sent', ...o});
const PRICE = {song: 149000, download: 99000};
async function pay(ref, orderId, items, status, grant = items, o = {}) {
  const paid = ['PAID', 'REVIEW_REQUIRED', 'REFUNDED'].includes(status);
  await ins('payment_attempts', {payment_id: `p-${ref}`, order_id: orderId, provider: 'vnpay', environment: 'test', tmn_code: 'FAKE', txn_ref: ref, idempotency_key: ref, amount_vnd: items.reduce((n, i) => n + PRICE[i], 0), chosen: 0, status, created_at: now - 2 * H, expires_at: now - H, paid_at: paid ? now - 1.5 * H : null, ...o});
  for (const i of items) await ins('payment_items', {payment_id: `p-${ref}`, product_id: i, title_snapshot: i, unit_amount_vnd: PRICE[i]});
  for (const i of paid ? grant : []) await ins('entitlements', {order_id: orderId, product_id: i, payment_id: `p-${ref}`, granted_at: now - 1.5 * H});
}
async function login(email, name) {
  const token = createHash('sha256').update(email).digest('hex');
  await ins('users', {email, name, created_at: now - 50 * H, last_login_at: now, terms_version: '18/12/2026'});
  await ins('sessions', {token_hash: createHash('sha256').update(token).digest('hex'), email, created_at: now, expires_at: now + 90 * 24 * H});
  return `ss_sid=${token}`;
}

await order('minh1', 'Gửi vợ yêu', 'minh@vidu.vn'); await pay('SSM1', 'minh1', ['song'], 'PAID', [], {provider_transaction_no: 'GIALAPSSM1'});
await order('minh2', 'Ngày mình cưới', 'minh@vidu.vn', {created_at: now - 30 * H, unlocked_at: now - 29 * H, chosen: 0, email_status: 'failed', regens: '[{"status":"ready"},{"status":"failed"}]'});
await pay('SSM2', 'minh2', ['song'], 'PAID'); await pay('SSM3', 'minh2', ['song'], 'REVIEW_REQUIRED', []); await pay('SSM4', 'minh2', ['download'], 'EXPIRED');
await order('minh3', 'Con trai của bố', 'minh@vidu.vn', {created_at: now - 40 * H, stage: 'failed', error: 'Tài khoản RunningHub hết tiền: insufficient balance'});
await order('minh4', 'Chuyến xe về quê', 'minh@vidu.vn', {created_at: now - 60_000, stage: 'producer', email_status: 'pending', busy_until: now + 99 * H});
await order('minh5', 'BIMAT_DAXOA', 'minh@vidu.vn', {stage: 'deleted'});
await order('lan1', 'BIMAT_CUALAN', 'lan@vidu.vn'); await pay('SSLAN', 'lan1', ['song'], 'PAID');
const claim = (id, email, o = {}) => ins('claims', {id, created_at: now - H, kind: 'service', issue: 'Bị trừ tiền 2 lần', name: 'BIMAT_TEN', email, user_email: email, phone: '0900000000', order_id: 'minh2', description: 'BIMAT_MOTA', file_token: 'x', consent_at: now, ...o});
await claim('KN-261228-AAAA', 'minh@vidu.vn'); await claim('KN-261228-BBBB', 'lan@vidu.vn', {order_id: 'lan1'});
const minh = await login('minh@vidu.vn', 'Minh');
const lan = await login('lan@vidu.vn', 'Lan');
if (SERVE) {
  console.log(`Server: ${await mf.ready}${real ? ' (AI that)' : ' (AI gia)'}`);
  await new Promise(() => {});
}

let n = 0;
const is = (name, a, b) => (assert.deepEqual(a, b, name), n++);
const ok = (name, v) => (assert.ok(v, name), n++);
const call = async (cookie, text, ip = '1.1.1.1') => {
  const r = await mf.dispatchFetch('https://v1.test/api/support', {method: text === undefined ? 'GET' : 'POST', headers: {'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...(cookie && {Cookie: cookie})}, ...(text !== undefined && {body: JSON.stringify({text})})});
  return {status: r.status, cookie: r.headers.get('set-cookie'), ...(await r.json())};
};
const prompt = () => JSON.stringify(asked.at(-1).body.messages);
const user = () => asked.at(-1).body.messages[1].content;

// Khach da dang nhap: the va nut dung tu du lieu cua chinh ho
answer = {reply: 'Đã thu mà chưa mở', button: 'claim', card: 'SSM1', issue: 'Đã thanh toán nhưng bài chưa mở khoá'};
let r = await call(minh, 'trả tiền rồi mà bài vẫn khoá');
is('tra loi, con 29 luot', [r.status, r.messages.length, r.messages[1].text, r.left], [200, 2, 'Đã thu mà chưa mở', 29]);
is('the giao dich lay tu database', [r.messages[1].card.title, r.messages[1].card.status, r.messages[1].card.rows[1][1]], ['Gửi vợ yêu', {tone: 'bad', text: 'Đã thu, chưa mở gói'}, '149.000₫']);
is('nut', r.messages[1].acts, [{kind: 'claim', label: 'Gửi khiếu nại'}, {kind: 'song', label: 'Mở bài', orderId: 'minh1'}]);
is('dien san khieu nai', [r.messages[1].claim.issue, r.messages[1].claim.orderId], ['Đã thanh toán nhưng bài chưa mở khoá', 'minh1']);
ok('mo ta co cau khach hoi va so lieu', /^trả tiền rồi mà bài vẫn khoá\n\nGiao dịch SSM1: .*149\.000₫/.test(r.messages[1].claim.description));
const body = asked[0].body;
is('goi dung model va khuon', [asked[0].to, body.model, body.reasoning_effort, body.response_format.type, body.service_tier], ['api.openai.com', 'gpt-6.1-terra', 'low', 'json_schema', undefined]);
is('khong lo du lieu khong duoc dua cho AI', prompt().match(/BIMAT_\w+|\w+@vidu\.vn|0900000000|SSLAN|KN-261228-BBBB|RunningHub|insufficient/g), null);
for (const t of ['[b1] "Chuyến xe về quê"', 'Đang phổ nhạc', 'đã thu nhưng chưa mở gói Cơ bản', 'còn 1 lượt tạo lại', 'email báo bài xong: gửi lỗi', 'Tạo lỗi: lỗi kỹ thuật phía Solsong', 'Hết hạn, chưa thu tiền', 'Cần đối soát', 'KN-261228-AAAA · Bị trừ tiền 2 lần · về bài "Ngày mình cưới" · Đã nhận, chờ xử lý']) ok(`du lieu co: ${t}`, user().includes(t));
ok('tai lieu da dien gia', body.messages[0].content.includes('149.000₫') && !body.messages[0].content.includes('{{'));

answer = {reply: 'x', button: 'songs', card: 'SSLAN', issue: ''};
r = await call(minh, 'xem đơn khác');
is('ma cua nguoi khac: khong hien the', [r.messages[1].card, r.messages[1].acts], [undefined, [{kind: 'songs', label: 'Bài hát của bạn'}]]);
answer = {reply: 'x', button: 'songs', card: '[b1]', issue: ''};
r = await call(minh, 'bài xong chưa');
is('the bai hat', [r.messages[1].card.title, r.messages[1].card.status, r.messages[1].acts[0].orderId], ['Chuyến xe về quê', {tone: 'wip', text: 'Đang phổ nhạc'}, 'minh4']);
ok('AI thay lai doan truoc', user().includes('Khách: trả tiền rồi mà bài vẫn khoá') && user().includes('Trợ lý: Đã thu mà chưa mở'));
r = await call(minh, 'thẻ 9704 1234 5678 9012 của mình, zalo 0912 345 678, mail a.b@c.com, mã SSM1, 149000');
is('che so the, so dien thoai, email', r.messages[0].text, 'thẻ [số thẻ] của mình, zalo [số điện thoại], mail [email], mã SSM1, 149000');
is('mo lai thay du doan chat', (await call(minh)).messages.length, 8);
is('nguoi khac khong thay', (await call(lan)).messages, []);

// AI hong: khong tru luot, khong luu
down = true;
r = await call(minh, 'câu này hỏng');
is('AI hong', [r.status, r.limit, asked.at(-1).to], [502, false, 'www.runninghub.ai']);
down = false;
r = await call(minh);
is('khong tru luot, khong luu', [r.left, r.messages.length], [26, 8]);
is('cau rong', (await call(minh, '   ')).status, 400);

// Khach chua dang nhap
answer = {reply: 'Đăng nhập nhé', button: 'login', card: 'SSM1', issue: ''};
r = await call(null, 'kiểm tra đơn của tôi');
is('khach la: moi dang nhap, khong co the', [r.messages[1].acts, r.messages[1].card, r.left], [[{kind: 'login', label: 'Đăng nhập'}], undefined, 9]);
ok('prompt khong co du lieu', user().includes('CHƯA đăng nhập') && !user().includes('SSM1'));
ok('cookie khoa voi script', /ss_help=[0-9a-f]{32};.*HttpOnly;.*Secure/i.test(r.cookie));
const guest = r.cookie.split(';')[0];
is('khach la mo lai', (await call(guest)).messages.length, 2);
for (let i = 0; i < 9; i++) r = await call(guest, 'nữa');
is('het 10 luot', r.left, 0);
r = await call(guest, 'nữa');
is('cau 11 bi chan, noi ro', [r.status, r.limit], [429, true]);
for (let i = 0; i < 50; i++) r = await call(null, 'x', '1.1.1.1');
is('xoa cookie van bi chan theo mang', [(await call(null, 'x', '1.1.1.1')).status, (await call(null, 'x', '2.2.2.2')).status], [429, 200]);
const calls = asked.length;
await db.prepare("UPDATE support_usage SET n = 29 WHERE key = 'minh@vidu.vn'").run();
is('hai cau cung luc, con mot luot', (await Promise.all([call(minh, 'a'), call(minh, 'b')])).map(x => x.status).sort(), [200, 429]);
is('cau bi chan khong goi AI', asked.length, calls + 1);

// So chi tieu va don dep
const spend = await db.prepare("SELECT calls, usd FROM api_spend WHERE kind = 'support' AND provider = 'openai'").first();
ok('ghi chi tieu theo gia Terra, co tinh phan luu dem', Math.abs(spend.usd / spend.calls - (1000 * 1 + 6000 * 0.05 + 100 * 5) / 1e6) < 1e-9);
await db.prepare("UPDATE support_messages SET created_at = ? WHERE who = 'minh@vidu.vn' AND text = 'xem đơn khác'").bind(now - 31 * 24 * H).run();
is('qua 30 ngay khong hien', (await call(minh)).messages.some(m => m.text === 'xem đơn khác'), false);
await (await mf.getWorker()).scheduled({scheduledTime: new Date(Date.UTC(2026, 11, 28, 1, 10)), cron: '* * * * *'});
is('cron xoa han', (await db.prepare("SELECT COUNT(*) AS n FROM support_messages WHERE text = 'xem đơn khác'").first()).n, 0);
console.log(`Đạt ${n} kiểm tra`);
await mf.dispose();
