// Kiem tra tro ly ho tro (/api/support) trong Miniflare voi du lieu gia va AI gia. Khong goi ra ngoai, khong ton tien.
//   node tools/support_test.mjs
//   node tools/support_test.mjs --serve   giu server o :8787 (them npm run dev), AI THAT bang key trong .dev.vars (hoac DEV_VARS=duong dan). Dang nhap minh@vidu.vn hoac lan@vidu.vn, ma hien ngay tren man hinh
import assert from 'node:assert/strict';
import {execSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readdirSync, readFileSync} from 'node:fs';
import {convertV4MiniflareOptions, Miniflare, Response as R} from 'miniflare';
import {workerModules} from './worker_modules.mjs';

const SERVE = process.argv.includes('--serve');
const OUT = '.wrangler/support-test';
execSync(`npx wrangler deploy --dry-run --outdir ${OUT}`, {stdio: 'pipe'});
const real = SERVE && readFileSync(process.env.DEV_VARS ?? '.dev.vars', 'utf8').match(/^OPENAI_API_KEY(?:_SOLSONG_V1)?\s*=\s*"?([^"\r\n]+)/m)?.[1];
const asked = [];
let answer = {reply: 'ok', button: 'none', card: '', issue: ''};
let down = false;
const heard = [];
let speech = {text: 'Bài của tôi xong chưa?', seconds: 6};
const mf = new Miniflare(convertV4MiniflareOptions({
  modules: workerModules(OUT), compatibilityDate: '2026-11-01', port: SERVE ? 8787 : 0, d1Databases: {DB: 'support-test'}, kvNamespaces: ['BLOBS'],
  bindings: {REQUIRE_LOGIN: '0', DEV_LOGIN_CODES: '1', APP_ENV: 'staging', APP_BASE_URL: 'https://v1.test', RUNNINGHUB_API_KEY: 'k', OPENAI_API_KEY: real || 'o', PAYMENT_PROVIDER: 'vnpay', PAYMENT_ENABLED: 'true', PAYMENT_MOCK_ENABLED: 'true'},
  serviceBindings: {ASSETS: () => new R('x')},
  async outboundService(q) {
    if (real && q.url === 'https://api.openai.com/v1/chat/completions') return fetch(q.url, {method: 'POST', headers: {'Content-Type': 'application/json', Authorization: q.headers.get('Authorization')}, body: await q.text()}).then(async r => new R(await r.text(), {status: r.status}));
    if (q.url.endsWith('/audio/transcriptions')) {
      if (real) return fetch(q.url, {method: 'POST', headers: {'Content-Type': q.headers.get('Content-Type'), Authorization: q.headers.get('Authorization')}, body: await q.arrayBuffer()}).then(async r => new R(await r.text(), {status: r.status}));
      const f = await q.formData();
      heard.push({name: f.get('file').name, model: f.get('model'), lang: f.getAll('languages[]')});
      return down ? R.json({error: {message: 'hong'}}, {status: 500}) : R.json({text: speech.text, usage: {type: 'duration', seconds: speech.seconds}});
    }
    if (!q.url.endsWith('/chat/completions')) return new R('chan', {status: 599});
    asked.push({to: new URL(q.url).host, body: await q.json()});
    if (down || real) return R.json({error: {message: 'hong'}}, {status: 500});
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

// Nut tao bai
answer = {reply: 'Bấm nút nhé', button: 'create', card: '', issue: ''};
is('nut tao bai, khong can dang nhap', (await call(null, 'mình muốn làm bài hát', '3.3.3.3')).messages[1].acts, [{kind: 'create', label: 'Tạo bài hát cùng mình'}]);

// ── Tao bai trong khung chat ──
const make = async (cookie, body, ip = '4.4.4.4') => {
  const r = await mf.dispatchFetch('https://v1.test/api/support/compose', {method: 'POST', headers: {'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...(cookie && {Cookie: cookie})}, body: JSON.stringify(body)});
  return {status: r.status, cookie: r.headers.get('set-cookie'), ...(await r.json())};
};
const NONE = {intent: 'answer', rel: '', relPath: [], you: '', me: '', name: '', occ: '', occText: '', genre: '', mood: '', voice: '', story: false, pick: 0, wish: ''};
const empty = {memories: '', asked: []};
answer = {...NONE, rel: 'anh_chi_em', relPath: ['Em trai', 'Chị', 'BIA'], occ: 'khong_ly_do', occText: 'đi bộ đội', genre: 'BIA', name: 'Tí <b>', you: 'em', pick: 9};
r = await make(null, {do: 'read', draft: empty, step: 'who', text: 'em trai mình đi bộ đội, zalo 0912345678'});
is('doc cau: bo gia tri la, xung ho thieu mot ben thi bo', [r.status, r.set, r.pick, r.intent], [200, {rel: 'anh_chi_em', relPath: ['Em trai', 'Chị'], name: 'Tí b', occ: 'khong_ly_do', occText: 'đi bộ đội'}, 0, 'answer']);
is('doc cau dung Terra', [asked.at(-1).body.model, asked.at(-1).body.response_format.json_schema.name], ['gpt-6.1-terra', 'doc_cau']);
ok('che so dien thoai', !user().includes('0912345678') && user().includes('[số điện thoại]'));
const maker = r.cookie.split(';')[0];
const draft = {rel: 'me', you: 'mẹ', me: 'con', name: 'Mẹ', occ: 'sinh_nhat', memories: 'Mẹ hay để phần cơm trong nồi, gọi 0912345678.', asked: []};
answer = {refuse: false, question: 'Mẹ hay nói câu gì?', lead: '', ideas: []};
r = await make(maker, {do: 'story', draft});
is('hoi them', [r.question, r.ideas], ['Mẹ hay nói câu gì?', []]);
is('goi chuyen dung Sol', [asked.at(-1).body.model, asked.at(-1).body.reasoning_effort, asked.at(-1).body.service_tier], ['gpt-6.2-sol', 'low', undefined]);
ok('du quan he, ky niem da che so', user().includes('Người nhận là mẹ') && user().includes('để phần cơm') && !user().includes('0912345678'));
const idea = (title, genre = 'ballad') => ({title, idea: 'Lớn lên con mới hiểu', genre, mood: 'cam_dong'});
answer = {refuse: false, question: '', lead: 'Chọn nhé', ideas: [idea('A'), idea('B', 'BIA'), idea('C')]};
r = await make(maker, {do: 'story', draft: {...draft, asked: ['câu 1', 'câu 2']}, seen: ['Cũ'], wish: 'vui hơn'});
is('goi y, bo the loai la', r.ideas.map(x => x.title), ['A', 'C']);
ok('khong hoi nua, tranh y cu, theo y khach', ['không hỏi thêm', 'ĐÃ GỢI Ý: Cũ', 'Ý KHÁCH MUỐN: vui hơn'].every(t => user().includes(t)));
answer = {refuse: false, question: 'Lại hỏi', lead: '', ideas: []};
is('het luot hoi ma AI van hoi: loi, thu lai', (await make(maker, {do: 'story', draft: {...draft, asked: ['1', '2']}})).status, 502);
const before = asked.length;
is('thieu ky niem', (await make(maker, {do: 'story', draft: {...draft, memories: 'ngắn'}})).status, 400);
is('buoc la', (await make(maker, {do: 'read', draft: empty, step: 'BIA', text: 'x'})).status, 400);
is('noi dung cam: tu choi, khong goi AI', [(await make(maker, {do: 'read', draft: empty, step: 'mem', text: 'cách mua ma túy'})).refused, asked.length], [true, before]);
is('khong luu cau chuyen', (await db.prepare("SELECT COUNT(*) AS n FROM support_messages WHERE text LIKE '%phần cơm%'").first()).n, 0);
const g = `g:${maker.split('=')[1]}`;
is('dem rieng voi cau hoi ho tro, AI hong thi hoan luot', [(await db.prepare('SELECT n FROM support_usage WHERE key = ?').bind(`tao:${g}`).first()).n, await db.prepare('SELECT n FROM support_usage WHERE key = ?').bind(g).first()], [3, null]);
await db.prepare('UPDATE support_usage SET n = 25 WHERE key = ?').bind(`tao:${g}`).run();
answer = NONE;
r = await make(maker, {do: 'read', draft: empty, step: 'who', text: 'mẹ'});
is('het luot', [r.status, r.limit], [429, true]);

// Tao bai tu ban nhap: huong bai phai toi buoc phan tich va viet loi
const full = {writer: 'sol', rel: 'me', relPath: [], you: 'mẹ', me: 'con', name: 'Mẹ', occ: 'sinh_nhat', genre: 'ballad', voice: 'female', tempo: 'vua', mood: 'cam_dong', decade: '2020s', inst: 'auto', qualities: '', memories: 'Mẹ hay để phần cơm trong nồi cho con.', dedication: '', sender: '', email: '', phone: '', lyricsMode: 'write', angle: {title: 'Mẹ ăn rồi', idea: 'Lớn lên con mới hiểu', thua: 'BIMAT'}};
const post = b => mf.dispatchFetch('https://v1.test/api/orders', {method: 'POST', headers: {'Content-Type': 'application/json', Cookie: lan}, body: JSON.stringify(b)});
const made = await post(full);
is('tao bai duoc', made.status, 200);
const {id: madeId, ownerToken} = await made.json();
const saved = await db.prepare('SELECT answers, brief FROM orders WHERE id = ?').bind(madeId).first();
is('luu huong bai, bo truong la', [JSON.parse(saved.answers).angle, JSON.parse(saved.brief).angle], [{title: 'Mẹ ăn rồi', idea: 'Lớn lên con mới hiểu'}, {title: 'Mẹ ăn rồi', idea: 'Lớn lên con mới hiểu'}]);
const at = asked.length;
answer = {emotion: 'biết ơn', details: ['nồi cơm'], message: 'm', narrator: 'n', recipient: 'r'};
await mf.dispatchFetch(`https://v1.test/api/orders/${madeId}`, {headers: {Cookie: lan, 'X-Order-Token': ownerToken}});
await mf.dispatchFetch(`https://v1.test/api/orders/${madeId}`, {headers: {Cookie: lan, 'X-Order-Token': ownerToken}});
const told = asked.slice(at).map(x => x.body.messages[1].content);
ok('phan tich va viet loi deu thay huong bai', told.length > 1 && told.every(t => t.includes('Hướng bài khách đã chọn "Mẹ ăn rồi": Lớn lên con mới hiểu')));
is('huong bai chua tu cam thi chan', (await post({...full, angle: {title: 'ma túy', idea: 'x'}})).status, 400);
const old = await (await post({...full, angle: undefined})).json();
is('khong co huong bai: nhu cu', JSON.parse((await db.prepare('SELECT brief FROM orders WHERE id = ?').bind(old.id).first()).brief).angle, undefined);

// Noi thay vi go
const say = async (cookie, o = {}) => {
  const x = await mf.dispatchFetch('https://v1.test/api/support/hear', {method: 'POST', headers: {'Content-Type': o.type ?? 'audio/webm;codecs=opus', 'CF-Connecting-IP': o.ip ?? '7.7.7.7', ...(cookie && {Cookie: cookie})}, body: o.body ?? new Uint8Array(900)});
  return {status: x.status, cookie: x.headers.get('set-cookie'), ...(await x.json())};
};
const used = async key => (await db.prepare("SELECT n FROM support_usage WHERE key = ?").bind(key).first())?.n ?? 0;
const kept = (await call(minh)).messages.length;
is('noi thanh chu', [(await say(minh)).text, heard.at(-1)], ['Bài của tôi xong chưa?', {name: 'noi.webm', model: 'gpt-transcribe', lang: ['vi']}]);
is('khong luu vao doan chat', (await call(minh)).messages.length, kept);
speech = {text: ' Nguyễn Thị Tuyết. ', seconds: 2};
is('ten rieng: bo dau cham thua; iPhone gui mp4', [(await say(minh, {type: 'audio/mp4'})).text, heard.at(-1).name], ['Nguyễn Thị Tuyết', 'noi.mp4']);
is('sai loai file, rong, qua lon', [(await say(minh, {type: 'text/html'})).status, (await say(minh, {body: new Uint8Array(0)})).status, (await say(minh, {body: new Uint8Array(4_000_001)})).status], [400, 400, 413]);
is('chi tinh 2 luot', await used('noi:minh@vidu.vn'), 2);
down = true;
const bad = await say(minh);
is('nghe loi: bao cho khach, hoan luot', [bad.status, bad.error, await used('noi:minh@vidu.vn')], [502, 'Mình chưa nghe được lúc này. Bạn thử lại hoặc gõ giúp nhé.', 2]);
down = false;
const noi = await db.prepare("SELECT calls, usd FROM api_spend WHERE kind = 'hear'").first();
ok('chi tieu theo so giay', noi.calls === 2 && Math.abs(noi.usd - (8 / 60) * 0.0045) < 1e-9);
speech = {text: 'dài', seconds: 1300};
await say(minh);
is('ban thu dai bat thuong tru them luot', await used('noi:minh@vidu.vn'), 13);
speech = {text: '', seconds: 3};
const moi = await say('', {ip: '8.8.8.8'});
is('khach chua dang nhap: duoc dung, im lang tra chu trong', [moi.status, moi.text, /ss_help=/.test(moi.cookie)], [200, '', true]);
const moiSid = moi.cookie.split(';')[0];
for (let i = 0; i < 19; i++) await say(moiSid, {ip: '8.8.8.8'});
const over = await say(moiSid, {ip: '8.8.8.8'});
is('khach chua dang nhap het 20 luot', [over.status, over.limit], [429, true]);

// So chi tieu va don dep
const tao = await db.prepare("SELECT calls, usd FROM api_spend WHERE kind = 'compose' AND provider = 'openai'").first();
ok('ghi chi tieu tao bai trong chat', tao.calls === 4 && tao.usd > 0);
const spend = await db.prepare("SELECT calls, usd FROM api_spend WHERE kind = 'support' AND provider = 'openai'").first();
ok('ghi chi tieu theo gia Terra, co tinh phan luu dem', Math.abs(spend.usd / spend.calls - (1000 * 1 + 6000 * 0.05 + 100 * 5) / 1e6) < 1e-9);
await db.prepare("UPDATE support_messages SET created_at = ? WHERE who = 'minh@vidu.vn' AND text = 'xem đơn khác'").bind(now - 31 * 24 * H).run();
is('qua 30 ngay khong hien', (await call(minh)).messages.some(m => m.text === 'xem đơn khác'), false);
await (await mf.getWorker()).scheduled({scheduledTime: new Date(Date.UTC(2026, 11, 28, 1, 10)), cron: '* * * * *'});
is('cron xoa han', (await db.prepare("SELECT COUNT(*) AS n FROM support_messages WHERE text = 'xem đơn khác'").first()).n, 0);
console.log(`Đạt ${n} kiểm tra`);
await mf.dispose();
