// Kiem tra API /admin trong Miniflare voi du lieu gia. Khong dung D1 that; moi request ra ngoai bi chan, VNPAY la cong gia.
//   node tools/admin_test.mjs            chay kiem tra
//   node tools/admin_test.mjs --serve    chay xong giu server o :8787 (them npm run dev, mo http://localhost:5180/admin.html)
import {workerModules} from './worker_modules.mjs';
import {execSync} from 'node:child_process';
import {createHash, createHmac, createSign, generateKeyPairSync} from 'node:crypto';
import {readdirSync, readFileSync} from 'node:fs';
import {convertV4MiniflareOptions, Miniflare, Response as MfResponse} from 'miniflare';
import {bootstrapSql} from './admin_bootstrap.mjs';

const OUT = '.wrangler/admin-test';
execSync(`npx wrangler deploy --dry-run --outdir ${OUT}`, {stdio: 'pipe'});
const SECRET = 'fake-vnpay-secret';
const DAY = 86400_000;
const now = Date.now();
let gateway = '00'; // ma cong gia tra ve; 'timeout' = khong tra loi hop le
const gatewayCalls = [];
const outside = [];
// Cloudflare Access gia: khoa RSA cua team.test, JWKS phuc vu qua outboundService
const ACCESS = {team: 'team.test', aud: 'aud-admin-test'};
const {privateKey: accessKey, publicKey: accessPub} = generateKeyPairSync('rsa', {modulusLength: 2048});
const accessJwks = {keys: [{...accessPub.export({format: 'jwk'}), kid: 'k1', alg: 'RS256', use: 'sig'}]};
const b64u = o => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function accessJwt(email, o = {}) {
  const t = Math.floor(Date.now() / 1000);
  const head = b64u({alg: 'RS256', kid: 'k1', typ: 'JWT'});
  const body = b64u({aud: [ACCESS.aud], email, iss: `https://${ACCESS.team}`, iat: t, exp: t + 600, ...o});
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(accessKey).toString('base64url');
  return `${head}.${body}.${sig}`;
}

/** Dat khi thu chay lai: tra loi thay RunningHub. */
let suno = null;
const options = {
  modules: workerModules(OUT),
  compatibilityDate: '2026-11-01', port: process.argv.includes('--serve') ? 8787 : 0, d1Databases: {DB: 'admin-test'}, kvNamespaces: ['BLOBS'],
  bindings: {
    RUNNINGHUB_API_KEY: 'rh-key-thu', OPENAI_API_KEY: 'oa-key-thu', DEV_LOGIN_CODES: '1', ADMIN_SECRET: 'x'.repeat(40), APP_ENV: 'local', APP_BASE_URL: 'https://admin.test', PAYMENT_PROVIDER: 'vnpay', PAYMENT_ENABLED: 'true', VNPAY_ENV: 'test',
    VNPAY_TMN_CODE: 'FAKE', VNPAY_HASH_SECRET: SECRET, VNPAY_PAYMENT_URL: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
    VNPAY_RETURN_URL: 'https://admin.test/r', VNPAY_IPN_URL: 'https://admin.test/i',
  },
  async outboundService(req) {
    if (req.url === `https://${ACCESS.team}/cdn-cgi/access/certs`) return MfResponse.json(accessJwks);
    if (req.url.endsWith('/accountStatus')) return MfResponse.json({code: 0, data: {remainMoney: '12.4'}});
    if (suno && req.url.includes('runninghub')) return suno(req);
    if (!req.url.startsWith('https://sandbox.vnpayment.vn/merchant_webapi/')) {
      outside.push(req.url);
      return new MfResponse('blocked', {status: 599});
    }
    const q = await req.json();
    gatewayCalls.push(q);
    if (gateway === 'timeout') return new MfResponse('bad gateway', {status: 502});
    const b = {vnp_ResponseId: 'r1', vnp_Command: q.vnp_Command, vnp_ResponseCode: gateway, vnp_Message: 'ok', vnp_TmnCode: 'FAKE', vnp_TxnRef: q.vnp_TxnRef, vnp_Amount: q.vnp_Amount ?? '14900000', vnp_BankCode: 'NCB', vnp_PayDate: '20261221100000', vnp_TransactionNo: '777', vnp_TransactionType: q.vnp_TransactionType ?? '01', vnp_TransactionStatus: q.vnp_Command === 'refund' ? '05' : '00', vnp_OrderInfo: q.vnp_OrderInfo};
    const common = ['vnp_ResponseId', 'vnp_Command', 'vnp_ResponseCode', 'vnp_Message', 'vnp_TmnCode', 'vnp_TxnRef', 'vnp_Amount', 'vnp_BankCode', 'vnp_PayDate', 'vnp_TransactionNo', 'vnp_TransactionType', 'vnp_TransactionStatus', 'vnp_OrderInfo'];
    const keys = q.vnp_Command === 'refund' ? common : [...common, 'vnp_PromotionCode', 'vnp_PromotionAmount'];
    b.vnp_SecureHash = createHmac('sha512', SECRET).update(keys.map(k => b[k] ?? '').join('|')).digest('hex');
    return MfResponse.json(b);
  },
};
const mf = new Miniflare(convertV4MiniflareOptions(options));
const db = await mf.getD1Database('DB');
/** Tach cau lenh, giu nguyen than trigger BEGIN...END. */
const statements = sql => `${sql.replace(/--.*$/gm, '')};`.match(/\s*CREATE TRIGGER[\s\S]*?END;|[^;]+;/g)?.map(s => s.trim()).filter(s => !/^;*$/.test(s)) ?? [];
const exec = async sql => { for (const s of statements(sql)) await db.prepare(s).run(); };
for (const f of readdirSync('migrations').sort()) await exec(readFileSync(`migrations/${f}`, 'utf8'));
await exec(bootstrapSql({qt: 'qt@staff.test|Vũ Hoàng', dh: 'dh@staff.test|Hà Nguyên'}));

// ── Du lieu gia. BIMAT_* khong bao gio duoc xuat hien trong tra loi API ──
const ins = (t, o) => db.prepare(`INSERT INTO ${t} (${Object.keys(o).join(',')}) VALUES (${Object.keys(o).map(() => '?').join(',')})`).bind(...Object.values(o)).run();
const order = (id, o = {}) => ins('orders', {
  id, created_at: now - 20 * 3600_000, updated_at: now - 60_000, stage: 'ready', writer: 'sol', answers: JSON.stringify({story: 'BIMAT_TRUYEN', email: 'khachhang@example.com'}), brief: '{"x":"BIMAT_BRIEF"}',
  lyrics: '{"title":"BIMAT_TEN"}', title: 'BIMAT_TEN', tags: 'BIMAT_PROMPT', takes: '[{"audioUrl":"https://x/BIMAT_A"},{"audioUrl":"https://x/BIMAT_B"}]', owner_email: 'khachhang@example.com', owner_token: `BIMAT_TOKEN${id}`, share_code: `BIMAT${id}`, ready_at: now - 20 * 3600_000 + 112_000, ...o,
});
const NAMES = {song: 149000, download: 99000, acoustic: 49000};
async function pay(ref, orderId, items, status, o = {}, grant = items) {
  const paid = !['PENDING', 'FAILED'].includes(status);
  await ins('payment_attempts', {payment_id: `p-${ref}`, order_id: orderId, provider: 'vnpay', environment: 'test', tmn_code: 'FAKE', txn_ref: ref, idempotency_key: ref, amount_vnd: items.reduce((n, i) => n + NAMES[i], 0), chosen: 0, status, created_at: now - 19 * 3600_000, expires_at: now - 18 * 3600_000, paid_at: paid ? now - 18 * 3600_000 : null, ...o});
  for (const i of items) await ins('payment_items', {payment_id: `p-${ref}`, product_id: i, title_snapshot: i, unit_amount_vnd: NAMES[i]});
  for (const i of paid ? grant : []) await ins('entitlements', {order_id: orderId, product_id: i, payment_id: `p-${ref}`, granted_at: now - 18 * 3600_000});
}
await ins('users', {email: 'khachhang@example.com', name: 'KHACHCU_HOTEN', created_at: now - 30 * DAY, terms_version: '2026-12-18', delete_at: now + 20 * DAY, delete_requested_at: now - 10 * DAY});
await order('aaaa00000001', {unlocked_at: now - 18 * 3600_000, chosen: 0, acoustic: '{"status":"failed","error":"BIMAT_ERR"}'}); await pay('SSA1', 'aaaa00000001', ['song', 'acoustic'], 'PAID');
await order('aaaa00000002', {unlocked_at: now - 9e6, chosen: 1}); await pay('SSA2', 'aaaa00000002', ['song', 'download'], 'PAID', {}, ['song']);
await order('aaaa00000003', {unlocked_at: now - 9e6, chosen: 1}); await pay('SSA3', 'aaaa00000003', ['song'], 'PAID');
await order('aaaa0000gial', {unlocked_at: now - 9e6, chosen: 0}); await pay('SSGIAL', 'aaaa0000gial', ['song'], 'PAID', {provider_transaction_no: 'GIALAPSSGIAL'});
await order('aaaa00000004'); await pay('SSA4', 'aaaa00000004', ['song'], 'PENDING');
await order('aaaa00000005', {stage: 'failed', error: 'Suno 429 BIMAT_ERR'});
await order('aaaa00000006', {unlocked_at: now - 9e6, chosen: 0}); await pay('SSA6A', 'aaaa00000006', ['song'], 'PAID'); await pay('SSA6B', 'aaaa00000006', ['song'], 'REVIEW_REQUIRED', {}, []);
await order('aaaa00000007', {unlocked_at: now - 9e6, chosen: 0}); await pay('SSA7', 'aaaa00000007', ['song', 'download'], 'PAID');
await order('aaaa00000008', {share_code: 'nghecongkhai'});
await order('aaaa00000009', {stage: 'producer', ready_at: null});
await ins('song_reports', {id: 'r1', order_id: 'aaaa00000008', reason: 'copyright', note: 'Giống bài khác', reporter: 'BIMAT_REP', created_at: now - 1e6});
const claim = (id, o) => ins('claims', {id, created_at: now - 30 * 3600_000, kind: 'service', issue: 'Chưa nhận được sản phẩm', name: 'Khách Một', email: 'khachhang@example.com', user_email: 'khachhang@example.com', description: 'NOIDUNG_KN', file_token: 'BIMAT_FILE', consent_at: now, ip: 'BIMAT_IP', ...o});
await claim('KN-261221-AAAA', {order_id: 'aaaa00000001', files: '[{"name":"anh.png","type":"image/png","size":3}]'});
await claim('KN-261221-BBBB', {order_id: 'aaaa00000004', issue: 'Bị trừ tiền 2 lần'});
await claim('KN-261221-CCCC', {kind: 'copyright', issue: 'Dùng lời của tôi', team: 'RT', order_id: null});
await (await mf.getKVNamespace('BLOBS')).put('claim/KN-261221-AAAA/0', new Uint8Array([1, 2, 3]), {metadata: {type: 'image/png', name: 'anh.png'}});

// ── Cong cu kiem tra ──
let pass = 0;
const fails = [];
const ok = (cond, name, extra) => { if (cond) pass++; else { fails.push(name); console.log(`✗ ${name}`, extra ?? ''); } };
const seen = [];
async function call(who, method, path, body, headers = {}) {
  const r = await mf.dispatchFetch(`http://localhost/api/admin${path}`, {method, headers: {...(who ? {Cookie: who.cookie} : {}), ...(method === 'GET' ? {} : {'X-Admin': '1', 'Content-Type': 'application/json'}), ...headers}, body: method === 'GET' ? undefined : JSON.stringify(body ?? {})});
  const text = await r.text();
  seen.push({who: who?.role ?? '-', path, text});
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return {status: r.status, json, text, headers: r.headers};
}
const get = (w, p) => call(w, 'GET', p);
const post = (w, p, b) => call(w, 'POST', p, b);
const expect = async (promise, status, name) => { const r = await promise; ok(r.status === status, `${name} → ${status}`, `${r.status} ${r.text.slice(0, 200)}`); return r; };
/** TOTP viet doc lap voi ma cua worker (node:crypto). */
function totp(secret, shift = 0) {
  let bits = '';
  for (const c of secret) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map(x => parseInt(x, 2)));
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + shift));
  const h = createHmac('sha1', key).update(msg).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const secrets = {};
async function login(email, role) {
  await db.prepare('UPDATE staff_login SET sent_at = 0 WHERE email = ?').bind(email).run();
  await db.prepare('UPDATE staff SET totp_step = 0 WHERE email = ?').bind(email).run();
  const a = await post(null, '/login/code', {email});
  const b = await post(null, '/login/verify', {email, code: a.json.devCode});
  if (b.json.enroll) secrets[email] = b.json.enroll.secret;
  const code = totp(secrets[email]);
  const c = await post(null, '/login/totp', {email, ticket: b.json.ticket, code});
  if (c.status !== 200) throw new Error(`login ${email}: ${c.text}`);
  return {role, email, cookie: c.headers.get('set-cookie').split(';')[0], ticket: b.json.ticket, code, set: c.headers.get('set-cookie')};
}

// ── 1. Dang nhap ──
await expect(get(null, '/me'), 401, 'Chưa đăng nhập');
await expect(get({cookie: 'ss_sid=abc'}, '/orders'), 401, 'Cookie khách không vào được');
await expect(call(null, 'POST', '/login/code', {email: 'qt@staff.test'}, {'X-Admin': ''}), 403, 'Ghi thiếu header X-Admin');
const stranger = await expect(post(null, '/login/code', {email: 'khachhang@example.com'}), 200, 'Email lạ vẫn trả ok');
ok(stranger.text === '{"ok":true}', 'Email lạ không được cấp mã');
await post(null, '/login/code', {email: 'qt@staff.test'});
for (let i = 0; i < 5; i++) await post(null, '/login/verify', {email: 'qt@staff.test', code: '000000'});
const QT = await login('qt@staff.test', 'QT');
ok(/HttpOnly/.test(QT.set) && /Secure/.test(QT.set) && /SameSite=Strict/.test(QT.set) && QT.set.startsWith('__Host-'), 'Cookie phiên khoá chặt', QT.set);
await expect(post(null, '/login/totp', {email: QT.email, ticket: QT.ticket, code: QT.code}), 400, 'Dùng lại vé và mã TOTP');
ok(!(await db.prepare('SELECT totp_secret AS s FROM staff WHERE email = ?').bind(QT.email).first()).s.includes(secrets[QT.email]), 'Khoá TOTP lưu dạng mã hoá');
{ // sai ma email 5 lan thi ma dung cung bi khoa
  await db.prepare('UPDATE staff_login SET sent_at = 0').run();
  const a = await post(null, '/login/code', {email: 'dh@staff.test'});
  const bad = a.json.devCode === '111111' ? '222222' : '111111';
  for (let i = 0; i < 5; i++) await post(null, '/login/verify', {email: 'dh@staff.test', code: bad});
  await expect(post(null, '/login/verify', {email: 'dh@staff.test', code: a.json.devCode}), 400, 'Khoá sau 5 lần sai');
}
await expect(post(null, '/login/start', {}), 200, 'Máy dev: không có Access thì dùng mã email').then(r => ok(r.json.email === null && !r.json.ticket, 'Máy dev: không cấp vé khi chưa có email'));
const DH = await login('dh@staff.test', 'DH');
{ // toi da 2 phien moi nguoi: dang nhap lan 3 day phien cu nhat ra
  const extra = [await login('dh@staff.test', 'DH'), await login('dh@staff.test', 'DH')];
  const n = (await db.prepare("SELECT COUNT(*) AS n FROM staff_sessions s JOIN staff t ON t.id = s.staff_id WHERE t.email = 'dh@staff.test'").first()).n;
  ok(n === 2, 'Mỗi nhân viên tối đa 2 phiên', n);
  ok((await get(DH, '/me')).status === 401, 'Phiên cũ nhất bị đẩy ra khi mở phiên thứ 3');
  ok((await get(extra[1], '/me')).status === 200, 'Phiên mới nhất vẫn dùng được');
  Object.assign(DH, extra[1]);
}
{ // v1 va ban chinh: khong bao gio hien ma, luon can ma ung dung; thieu cau hinh thi dong (503)
  const site = async (env, run) => {
    const m = new Miniflare(convertV4MiniflareOptions({...options, port: 0, bindings: {...options.bindings, ...env}}));
    const d = await m.getD1Database('DB');
    for (const f of readdirSync('migrations').sort()) for (const s of statements(readFileSync(`migrations/${f}`, 'utf8'))) await d.prepare(s).run();
    for (const s of statements(bootstrapSql({qt: 'qt@staff.test|A', dh: 'dh@staff.test|B'}))) await d.prepare(s).run();
    const send = async (path, body, cookie = '', host = 'v1.test', jwt = '', method = body ? 'POST' : 'GET') => {
      const r = await m.dispatchFetch(`https://${host}/api/admin${path}`, {method, headers: {'X-Admin': '1', 'Content-Type': 'application/json', Cookie: cookie, ...(jwt ? {'Cf-Access-Jwt-Assertion': jwt} : {})}, body: body && JSON.stringify(body)});
      return {status: r.status, json: await r.json().catch(() => null), cookie: r.headers.get('set-cookie')?.split(';')[0]};
    };
    await run(send, d, m);
    await m.dispose();
  };
  for (const appEnv of ['staging', 'production']) {
    await site({APP_ENV: appEnv}, async send => {
      const a = await send('/login/start', {});
      ok(a.status === 503 && !a.json.devCode, `${appEnv}: thiếu SMTP thì đóng, không hiện mã`, a.json);
      const l = await send('/login/code', {email: 'dh@staff.test'}, '', 'localhost');
      ok(!l.json.devCode, `${appEnv}: kể cả gọi từ localhost cũng không hiện mã`, l.json);
    });
    const full = {APP_ENV: appEnv, SMTP_GMAIL_USER: 'mail@staff.test', SMTP_GMAIL_APP_PASSWORD: 'x', CF_ACCESS_TEAM_DOMAIN: ACCESS.team, CF_ACCESS_AUD: ACCESS.aud};
    await site({...full, CF_ACCESS_AUD: ''}, async send => {
      ok((await send('/me', null, '', 'v1.test', accessJwt('dh@staff.test'))).status === 503, `${appEnv}: thiếu CF_ACCESS_AUD thì đóng`);
    });
    await site(full, async (send, d) => {
      const dh = 'dh@staff.test';
      ok((await send('/login/start', {})).status === 403, `${appEnv}: không có JWT Access bị chặn`);
      ok((await send('/login/start', {}, '', 'v1.test', 'a.b.c')).status === 403, `${appEnv}: JWT rác bị chặn`);
      ok((await send('/login/start', {}, '', 'v1.test', accessJwt(dh, {aud: ['khac']}))).status === 403, `${appEnv}: JWT sai aud bị chặn`);
      ok((await send('/login/start', {}, '', 'v1.test', accessJwt(dh, {exp: Math.floor(Date.now() / 1000) - 3600}))).status === 403, `${appEnv}: JWT hết hạn bị chặn`);
      ok((await send('/login/start', {}, '', 'v1.test', accessJwt(dh, {iss: 'https://khac.test'}))).status === 403, `${appEnv}: JWT sai iss bị chặn`);
      const forged = accessJwt(dh).split('.'); forged[1] = b64u({aud: [ACCESS.aud], email: 'qt@staff.test', iss: `https://${ACCESS.team}`, exp: Math.floor(Date.now() / 1000) + 600});
      ok((await send('/login/start', {}, '', 'v1.test', forged.join('.'))).status === 403, `${appEnv}: sửa email trong JWT (sai chữ ký) bị chặn`);
      const at = (path, body, who = dh) => send(path, body, '', 'v1.test', accessJwt(who));
      ok((await at('/login/code', {email: dh})).status === 404 && (await at('/login/verify', {email: dh, code: '000000'})).status === 404, `${appEnv}: mã email đã bỏ`);
      const st = await at('/login/start', {});
      ok(st.status === 200 && st.json.email === dh && st.json.ticket && st.json.enroll?.secret, `${appEnv}: qua Access là vào thẳng bước mã ứng dụng`, st.json);
      const la = await at('/login/start', {}, 'la@staff.test');
      ok(la.status === 403 && !la.json.ticket, `${appEnv}: qua Access nhưng không phải nhân viên thì chặn`, la.json);
      ok((await at('/login/totp', {email: dh, ticket: st.json.ticket, code: totp(st.json.enroll.secret)}, 'qt@staff.test')).status === 403, `${appEnv}: vé của người khác bị chặn`);
      const go = await at('/login/totp', {email: dh, ticket: st.json.ticket, code: totp(st.json.enroll.secret)});
      ok(go.status === 200 && !!go.cookie, `${appEnv}: mã ứng dụng đúng thì đăng nhập`, go.json);
      ok((await send('/me', null, go.cookie, 'v1.test', accessJwt(dh))).status === 200, `${appEnv}: phiên mới dùng được`);
      ok((await at('/login/start', {})).json.enroll === null, `${appEnv}: đã kích hoạt thì không hiện lại khoá`);
      // Sai nhieu lan: mo ve moi khong duoc tinh lai tu dau
      const bad = totp(st.json.enroll.secret, 50);
      for (let i = 0; i < 10; i++) await at('/login/totp', {email: dh, ticket: (await at('/login/start', {})).json.ticket, code: bad});
      const over = await at('/login/totp', {email: dh, ticket: (await at('/login/start', {})).json.ticket, code: totp(st.json.enroll.secret, 1)});
      ok(over.status === 429, `${appEnv}: sai 10 lần trong ngày thì khoá, kể cả mở lại trang`, over.json);
      await d.prepare("UPDATE staff_login SET day = '2020-01-01'").run();
      const next = await at('/login/totp', {email: dh, ticket: (await at('/login/start', {})).json.ticket, code: totp(st.json.enroll.secret, 1)});
      ok(next.status === 200, `${appEnv}: sang ngày mới thì đăng nhập lại được`, next.json);
    });
    await site(full, async (send, d) => {
      const id = (await d.prepare("SELECT id FROM staff WHERE email = 'dh@staff.test'").first()).id;
      await d.prepare("UPDATE staff SET status = 'active' WHERE id = ?").bind(id).run();
      const tok = 'phien-thu-' + appEnv;
      await d.prepare('INSERT INTO staff_sessions (token_hash, staff_id, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(createHash('sha256').update(tok).digest('hex'), id, Date.now(), Date.now() + 3600_000).run();
      const ck = `__Host-ss_admin=${tok}`;
      ok((await send('/me', null, ck, 'v1.test', accessJwt('dh@staff.test'))).status === 200, `${appEnv}: phiên đúng người qua Access thì vào được`);
      ok((await send('/me', null, ck, 'v1.test', accessJwt('qt@staff.test'))).status === 401, `${appEnv}: cookie của người khác qua Access của mình bị chặn`);
      ok((await send('/me', null, ck)).status === 403, `${appEnv}: có cookie nhưng không qua Access bị chặn`);
      const denied = await d.prepare("SELECT count(*) n FROM staff_audit WHERE perm = 'ACCESS' AND result = 'deny'").first();
      ok(denied.n >= 2, `${appEnv}: lượt bị Access chặn được ghi nhật ký`, denied);
      const jwt = accessJwt('dh@staff.test');
      const sw = r => send('/me/role', {role: r}, ck, 'v1.test', jwt);
      ok((await sw('TC')).status === 404, `${appEnv}: chưa đánh dấu tester thì không đổi vai trò được`);
      await d.prepare('UPDATE staff SET tester = 1 WHERE id = ?').bind(id).run();
      if (appEnv === 'staging') {
        ok((await send('/me', null, ck, 'v1.test', jwt)).json.canSwitchRole === true, 'v1: tester thấy nút đổi vai trò');
        ok((await sw('XX')).status === 400, 'v1: vai trò lạ bị từ chối');
        ok((await sw('TC')).status === 200, 'v1: tester đổi sang TC');
        const me = (await send('/me', null, ck, 'v1.test', jwt)).json;
        ok(me.role === 'TC' && me.delegations.some(x => x.perm === 'F06') && me.delegations.some(x => x.perm === 'F07'), 'v1: tester ở vai TC có sẵn ủy quyền duyệt và gửi lệnh hoàn', me);
        ok((await d.prepare("SELECT count(*) n FROM staff_audit WHERE perm = 'TEST'").first()).n === 1, 'v1: lần đổi vai trò được ghi nhật ký');
        await sw('DH');
      } else {
        ok((await send('/me', null, ck, 'v1.test', jwt)).json.canSwitchRole === false, `${appEnv}: bản chính không có nút đổi vai trò dù cột tester = 1`);
        ok((await sw('TC')).status === 404, `${appEnv}: bản chính không đổi vai trò được dù cột tester = 1`);
      }
    });
    // Dang nhap gia lap: chi v1; ban chinh du co bat nham bien van doi Access
    await site({...full, ADMIN_LOGIN_MOCK: 'true'}, async (send, d, m) => {
      const inn = await send('/login/mock', {role: 'QT', person: 1});
      if (appEnv !== 'staging') {
        ok(inn.status === 403 && !inn.cookie, `${appEnv}: bật nhầm ADMIN_LOGIN_MOCK vẫn phải qua Access`, inn);
        ok((await send('/login/mock', {role: 'QT', person: 1}, '', 'v1.test', accessJwt('dh@staff.test'))).status === 404, `${appEnv}: không có đăng nhập giả lập`);
        return;
      }
      ok((await send('/login/start', {})).json.mock === true, 'v1 giả lập: báo web hiện màn chọn vai trò');
      ok(inn.status === 200 && !!inn.cookie, 'v1 giả lập: chọn vai trò là vào', inn.json);
      ok((await send('/login/mock', {role: 'XX'})).status === 400, 'v1 giả lập: vai trò lạ bị từ chối');
      ok((await send('/me')).status === 401, 'v1 giả lập: chưa chọn vai trò thì vẫn chưa vào');
      const bot = (await send('/system/bot', null, inn.cookie)).json;
      const put = await send('/system/bot', {...bot.settings, pulse: 6, loud: {...bot.settings.loud, bad: false}}, inn.cookie, 'v1.test', '', 'PUT');
      const again = (await send('/system/bot', null, inn.cookie)).json;
      const ring = await send('/system/bot/test', {}, inn.cookie);
      const box = await m.getKVNamespace('BLOBS');
      ok(bot.demo === true && put.status === 200 && again.settings.pulse === 6 && again.demo === true && ring.status === 200, 'v1 giả lập: thử được cài đặt bot', {bot, put, again});
      ok((await box.get('health/settings')) === null && (await box.get('health/test')) === null, 'v1 giả lập: không đụng cài đặt và tin của bot thật');
      const staff = (await send('/staff', null, inn.cookie)).json;
      ok(Array.isArray(staff) && staff.some(x => x.email === 'qt1@thu.invalid') && !JSON.stringify(staff).includes('@staff.test'), 'v1 giả lập: che email nhân viên thật', staff);
      const mk = await send('/approvals', {kind: 'invite', target: 'moi@khach.test', name: 'Người mới', role: 'CS', reason: 'thử lời mời'}, inn.cookie);
      const dh1 = await send('/login/mock', {role: 'DH', person: 1});
      const row = await d.prepare("SELECT id FROM approvals WHERE target = 'moi@khach.test'").first();
      const dec = await send(`/approvals/${row?.id}/decide`, {approve: true, yes: true, decision: 'approve'}, dh1.cookie);
      ok(mk.status === 200 && dec.status === 200, 'v1 giả lập: thử được luồng hai người', {mk, dec});
      const sw = await send('/me/role', {role: 'TC'}, dh1.cookie);
      const me = (await send('/me', null, sw.cookie)).json;
      ok(me.role === 'TC' && me.email === 'tc1@thu.invalid', 'v1 giả lập: đổi vai trò sang tài khoản thử khác', me);
      ok((await send('/me', null, dh1.cookie)).json.role === 'DH', 'v1 giả lập: đổi vai trò không đụng người đang thử vai cũ');
      // Hop thu da bi cat: tra loi khach la 'skipped' (con hop thu thi se la sent hoac failed), gui lai email giao bi tu choi
      await d.prepare("INSERT INTO claims (id, created_at, kind, issue, name, email, description, file_token, consent_at) VALUES ('KN-THU', ?, 'service', 'x', 'Khách', 'that@khach.test', 'lh toi@khach.test', 't', 1)").bind(Date.now()).run();
      const cs = await send('/login/mock', {role: 'CS', person: 2});
      await send('/claims/KN-THU/take', {}, cs.cookie);
      const rp = await send('/claims/KN-THU/act', {type: 'reply', text: 'Solsong đang xử lý ạ'}, cs.cookie);
      const ev = await d.prepare("SELECT mail_status m FROM claim_events WHERE type = 'reply'").first();
      ok(rp.status === 200 && ev?.m === 'skipped', 'v1 giả lập: trả lời khách không gửi email thật', {rp, ev});
      ok(!JSON.stringify(rp.json).includes('@khach.test'), 'v1 giả lập: che cả email nằm trong nội dung khiếu nại', rp.json);
      await d.prepare("INSERT INTO orders (id, created_at, updated_at, stage, writer, answers, brief, owner_email) VALUES ('thu-mail', 1, 1, 'ready', 'sol', '{}', '{}', 'that@khach.test')").run();
      const vh = await send('/login/mock', {role: 'VH', person: 1});
      await d.prepare("INSERT INTO order_assignments (order_id, staff_id, assigned_by, assigned_at) VALUES ('thu-mail', 'st_thu_vh1', 'x', 1)").run();
      const rs = await send('/orders/thu-mail/resend', {}, vh.cookie);
      ok(rs.status === 409 && rs.json.error.startsWith('Bản thử'), 'v1 giả lập: không gửi lại email giao', rs);
      // Ho so khach: ai cung vao duoc nen che ca ten, noi dung; khong cho bam viec ton tien
      await d.prepare("INSERT INTO users (email, name, phone, created_at) VALUES ('that@khach.test', 'TENTHAT', '0909999888', 1)").run();
      await d.prepare("UPDATE orders SET answers = ?, sing_video = ? WHERE id = 'thu-mail'").bind(JSON.stringify({name: 'NHANTHAT', memories: 'CHUYENTHAT'}), JSON.stringify({gen: 0, active: false, submits: 3, reshoots: 0, cost: 0, shoot: {model: 'h3', stage: 'review', jobId: 'j', startedAt: 1, start: 0, end: 10, dur: 90, points: [0, 10], cams: [{tries: 1, clip: {id: 'k', parts: 1}}], parts: 1, size: 1, joinTries: 0, review: {at: Date.now(), cams: [0]}}})).run();
      const ls = await send('/customers/search', {}, cs.cookie);
      const who = ls.json.rows[0];
      const shown = [ls, await send(`/customers/${who.ref}`, null, cs.cookie), await send(`/customers/${who.ref}/reveal`, {what: 'phone'}, cs.cookie), await send('/orders/thu-mail/reveal', {}, vh.cookie), await send('/review', null, vh.cookie)];
      ok(shown.every(x => x.status === 200) && !/TENTHAT|0909999888|NHANTHAT|CHUYENTHAT|that@khach/.test(JSON.stringify(shown)) && shown[4].json[0].videoUrl === '/api/admin/review/thu-mail/video', 'v1 giả lập: che tên, liên hệ, nội dung khách', shown.map(x => x.json));
      ok((await send('/customers/search', {q: 'that@khach.test'}, cs.cookie)).status === 409, 'v1 giả lập: không dò được email khách');
      await (await m.getKVNamespace('BLOBS')).put('singmp4/thu-mail/j/0', 'v');
      ok((await send('/review/thu-mail/video', null, vh.cookie)).status === 200 && (await send('/review/thu-mail', {how: 'reshoot'}, vh.cookie)).status === 409, 'v1 giả lập: mở đường xem video chờ duyệt, không cho quay lại tốn tiền');
      // Ten bai, anh, nhac mo nhu ban chinh; xoa thu duoc nhung khong tu xoa han
      await d.prepare("INSERT INTO orders (id, created_at, updated_at, stage, writer, answers, brief, title, takes, owner_email) VALUES ('thu-xoa', 1, 1, 'ready', 'sol', '{}', '{}', 'TENBAITHAT', '[{\"coverUrl\":\"/api/media/cover/thu-xoa/0\"}]', 'that@khach.test')").run();
      const ad = await send('/login/mock', {role: 'AD', person: 1});
      const lo = await send('/orders?q=thu-xoa', null, ad.cookie);
      ok(lo.status === 200 && lo.json.rows[0].song.title === 'TENBAITHAT' && lo.json.rows[0].song.cover && !JSON.stringify(lo.json).includes('that@khach'), 'v1 giả lập: hiện tên bài, ảnh bìa, vẫn che email', lo.json);
      const blobs = await m.getKVNamespace('BLOBS');
      for (const k of ['audio', 'cover']) await blobs.put(`${k}/thu-xoa/0`, 'tep');
      ok((await send('/orders/thu-xoa/audio/0', null, ad.cookie)).status === 200 && (await send('/orders/thu-xoa/cover', null, ad.cookie)).status === 200, 'v1 giả lập: nghe bài, xem ảnh bìa');
      ok((await send('/orders/thu-xoa/audio/0', null, vh.cookie)).status === 403, 'v1 giả lập: vai trò khác vẫn không nghe được');
      const rm = await send('/trash', {ids: ['thu-xoa'], what: 'all', reason: 'thử nút xoá'}, ad.cookie);
      const bin = await send('/trash', null, ad.cookie);
      ok(rm.json.done === 1 && bin.json.rows[0].purgeAt === null && bin.json.rows[0].song.title === 'TENBAITHAT', 'v1 giả lập: xoá được, không tự xoá hẳn', {rm, bin});
      ok((await send(`/trash/${bin.json.rows[0].id}/restore`, {}, ad.cookie)).status === 200, 'v1 giả lập: khôi phục được');
    });
    await site({APP_ENV: appEnv, ADMIN_SECRET: 'short'}, async send => {
      ok((await send('/me')).status === 503, `${appEnv}: ADMIN_SECRET ngắn thì mọi API admin trả 503`);
    });
  }
}

// ── 2. Moi nhan vien, hai nguoi ──
const S = {QT, DH};
const approve = async (match, who = DH, decision = 'approve', reason = 'đồng ý nhé') => {
  const a = (await get(who, '/approvals')).json.find(x => x.status === 'pending' && match(x));
  return post(who, `/approvals/${a?.id}/decide`, {decision, reason});
};
for (const [key, role] of [['QV', 'QV'], ['VH', 'VH'], ['CS', 'CS'], ['CS2', 'CS'], ['TC1', 'TC'], ['TC2', 'TC'], ['TC3', 'TC'], ['RT1', 'RT'], ['RT2', 'RT'], ['KT', 'KT']]) {
  const email = `${key.toLowerCase()}@staff.test`;
  await expect(post(QT, '/approvals', {kind: 'invite', target: email, name: `Nhân viên ${key}`, role, reason: 'nhân sự mới'}), 200, `Mời ${key}`);
  if (key === 'QV') {
    ok(!(await db.prepare('SELECT 1 FROM staff WHERE email = ?').bind(email).first()), 'Chưa duyệt thì chưa có tài khoản');
    const id = (await get(QT, '/approvals')).json[0].id;
    await expect(post(QT, `/approvals/${id}/decide`, {decision: 'approve'}), 403, 'QT tự duyệt');
  }
  await expect(approve(x => x.target === email), 200, `Duyệt ${key}`);
  S[key] = await login(email, role);
}
const {QV, VH, CS, CS2, TC1, TC2, TC3, RT1, RT2, KT} = S;
await expect(post(QT, '/approvals', {kind: 'role', target: 'qt@staff.test', role: 'TC', reason: 'tự nâng quyền'}), 403, 'QT tự đổi vai trò');
await expect(post(DH, '/approvals', {kind: 'invite', target: 'x@staff.test', name: 'Xin', role: 'TC', reason: 'nhân sự mới'}), 403, 'DH không lập đề nghị');

// Don co video ban hat bi giu lai vi may nghi lech mieng, va mot khach rieng de thu ho so
const KH = 'kh00000000000001';
await ins('users', {ref: KH, email: 'khachhai@example.com', name: 'Khách Hai', phone: '0901234567', created_at: now - DAY, last_login_at: now});
await ins('sessions', {token_hash: 'x', email: 'khachhai@example.com', created_at: now, expires_at: now + DAY});
const clip = (id, sync, passed) => ({tries: 1, clip: {id, parts: 1, size: 10, cost: 1.2, from: now - 9e5, to: now - 6e5, sync, ...(passed ? {passed} : {})}});
const sing = {gen: 0, active: false, photos: 1, submits: 3, reshoots: 0, onShare: false, cost: 3.6, shoot: {model: 'h3', stage: 'review', jobId: 'jobgiu', startedAt: now - 70 * 60_000, take: '0', dur: 180, start: 0, end: 30, studio: 'tet', look: 'BIMAT_LOOK', points: [0, 10, 20, 30],
  cams: [clip('k0', [[0, 0.98]]), clip('k1', [[0, 0.2], [0, 0.3]]), clip('k2', [[90, 0.95], [-80, 0.97]])], joinTries: 0, size: 6, parts: 1, saved: 1, height: 1440, review: {at: now - 5 * 60_000, cams: [1, 2]}}};
await order('aaaa00sing01', {owner_email: 'khachhai@example.com', unlocked_at: now - 9e6, chosen: 0, cost_usd: 0.08, sing_video: JSON.stringify(sing), answers: JSON.stringify({occ: 'tet', genre: 'ballad', voice: 'female', name: 'TENRIENG', memories: 'KYNIEMRIENG', email: 'khachhai@example.com'})});
await pay('SSSING', 'aaaa00sing01', ['song'], 'PAID');
await ins('payment_attempts', {payment_id: 'p-SSSING2', order_id: 'aaaa00sing01', provider: 'vnpay', environment: 'test', tmn_code: 'FAKE', txn_ref: 'SSSING2', idempotency_key: 'SSSING2', amount_vnd: 499000, chosen: 0, status: 'PAID', created_at: now - 8e6, expires_at: now, paid_at: now - 8e6});
await ins('payment_items_ext', {payment_id: 'p-SSSING2', product_id: 'sing', title_snapshot: 'sing', unit_amount_vnd: 499000});
await ins('entitlements_ext', {order_id: 'aaaa00sing01', product_id: 'sing', payment_id: 'p-SSSING2', granted_at: now - 8e6});
await order('aaaa00hai002', {owner_email: 'khachhai@example.com', unlocked_at: now - 9e6, chosen: 0, cost_usd: 0.2}); await pay('SSHAI', 'aaaa00hai002', ['song'], 'PAID');
await (await mf.getKVNamespace('BLOBS')).put('singmp4/aaaa00sing01/jobgiu/0', new Uint8Array([1, 2, 3, 4, 5, 6]));
await (await mf.getKVNamespace('BLOBS')).put('audio/aaaa00hai002/0', new Uint8Array(5), {metadata: {contentType: 'audio/mpeg', size: 2_800_000, at: now - 1e6}});
const hdate = t => new Date(t + 7 * 3600_000).toISOString().slice(0, 10);
const tagOf = k => createHash('sha256').update(k).digest('hex').slice(0, 10);
for (const [day, provider, key, kind, calls, usd, ti, to] of [[hdate(now), 'runninghub', 'rh-key-thu', 'song', 3, 0.24, 0, 0], [hdate(now), 'openai', 'oa-key-thu', 'llm', 5, 0.4, 1000, 2000], [hdate(now - 90 * DAY), 'openai', 'BIMAT_KEY_CU', 'llm', 2, 1.5, 10, 20]]) await ins('api_spend', {day, provider, key_tag: tagOf(key), kind, calls, usd, tokens_in: ti, tokens_out: to});

// ── 3. Ma tran quyen, viet tay theo thiet ke ──
const READ = {
  '/home': 'DH QT QV VH CS TC RT KT', '/orders': 'DH QV VH CS TC', '/pay': 'DH TC', '/claims': 'DH QV CS TC RT', '/reports': 'RT', '/privacy': 'RT', '/staff': 'QT', '/audit': 'KT QT', '/system': 'DH QT QV VH', '/system/bot': 'DH QT QV VH',
  '/orders/export': 'DH QV VH CS TC', '/make': 'DH QV VH', '/files': 'DH QV VH', '/review': 'QV VH', '/money': 'DH TC', '/stats': 'DH QV TC', '/stats/export': 'DH QV TC', '/costs': 'DH QV', '/ai': 'DH QT QV', '/calls': 'DH QT QV', '/budget': 'DH QT QV', '/bills': 'DH TC', '/bills/report': 'DH TC', '/recon': 'DH TC', '/claims/perf': 'DH QV', '/alerts': 'QT KT', [`/customers/${KH}`]: 'CS RT',
};
const one = {DH, QT, QV, VH, CS, TC: TC1, RT: RT1, KT};
for (const [path, roles] of Object.entries(READ)) for (const [role, who] of Object.entries(one)) await expect(get(who, path), roles.split(' ').includes(role) ? 200 : 403, `${role} GET ${path}`);
const WRITE = [
  ['/customers/search', {}, 'CS RT'], [`/customers/${KH}/reveal`, {what: 'email'}, 'CS RT'], [`/customers/${KH}/lock`, {lock: true, reason: 'thử quyền'}, 'CS RT'], ['/orders/aaaa00000001/reveal', {}, 'QV VH CS RT'], ['/review/aaaa00sing01', {how: 'ok'}, 'QV VH'],
  ['/system/bot/test', {}, 'QT'], ['/orders/aaaa00000005/rerun', {}, 'QV VH'], ['/orders/aaaa00000001/gift', {}, 'QV VH CS'], ['/orders/aaaa00000001/gift-pack', {products: ['download'], reason: 'thử quyền'}, 'QV'], ['/orders/aaaa00000001/cancel', {reason: 'thử quyền'}, 'QV'], ['/orders/aaaa00000001/redo-done', {}, 'QV VH'], ['/recon', {}, 'TC'], ['/alerts/x', {how: 'lock'}, 'QT'], ['/alerts/x', {how: 'seen'}, 'QT KT'], ['/orders/aaaa00000001/assign', {staffId: 'x'}, 'QV'], ['/orders/aaaa00000001/resend', {}, 'VH'], ['/pay/SSA4/query', {}, 'TC'], ['/refunds', {ref: 'SSA3', amount: 1, reason: 'x'}, 'TC'],
  ['/claims/KN-261221-AAAA/take', {}, 'CS RT'], ['/claims/KN-261221-AAAA/assign', {}, 'QV'], ['/staff/nv_x', {action: 'lock'}, 'QT'], ['/approvals', {kind: 'invite', target: 'z@z.vn'}, 'QT'], ['/approvals', {kind: 'song_hide', target: 'aaaa00000008'}, 'RT'],
];
gateway = '91';
for (const [path, b, roles] of WRITE) for (const [role, who] of Object.entries(one)) if (!roles.split(' ').includes(role)) await expect(post(who, path, b), 403, `${role} POST ${path}`);
ok(gatewayCalls.length === 0, 'Lượt bị từ chối không gọi cổng');

// ── 3b. Tinh trang he thong ──
const blobs = await mf.getKVNamespace('BLOBS');
ok((await get(QT, '/system')).json.board === null && !(await get(QT, '/home')).json.alerts.some(a => a.go), 'Chưa có watchdog thì không báo gì');
const bot0 = (await get(QT, '/system/bot')).json;
ok(bot0.saved === null && bot0.settings.remindBad === 6 && bot0.settings.dailyAt === 8 && bot0.settings.pulse === 1 && bot0.settings.send.bad, 'Cài đặt bot mặc định');
const put = (who, b) => call(who, 'PUT', '/system/bot', b);
for (const [role, who] of Object.entries(one)) if (role !== 'QT') await expect(put(who, bot0.settings), 403, `${role} đổi cài đặt bot`);
const mine = {...bot0.settings, send: {...bot0.settings.send, bad: false, ok: false}, remindBad: 3, quiet: true, walletLow: 50, la: 'BIMAT'};
const saved = await put(QT, mine);
ok(saved.status === 200 && saved.json.settings.send.bad === true && saved.json.settings.send.ok === false && saved.json.settings.remindBad === 3 && !('la' in saved.json.settings) && !!saved.json.saved.by, 'Lưu cài đặt bot, tin lỗi không tắt được', saved);
ok(JSON.stringify((await get(QV, '/system/bot')).json) === JSON.stringify(saved.json), 'Người khác thấy cài đặt mới');
ok(!('demo' in saved.json) && !!(await blobs.get('health/settings')), 'Đăng nhập thật thì lưu cho bot thật');
for (const [b, why] of [[{}, 'rỗng'], [{...mine, remindBad: 5}, 'giờ nhắc lạ'], [{...mine, dailyAt: 24}, 'giờ 24'], [{...mine, pulse: 5}, 'chu kỳ lạ'], [{...mine, walletLow: 5, walletEmpty: 5}, 'ngưỡng ngược'], [{...mine, walletLow: null}, 'ngưỡng trống'], [{...mine, quietFrom: 7}, 'giờ yên trùng'], [{...mine, probe: 'x'}, 'công tắc lạ']]) await expect(put(QT, b), 400, `Cài đặt bot sai: ${why}`);
const row = await db.prepare("SELECT reason FROM staff_audit WHERE perm = 'R03' AND result = 'allow' ORDER BY at DESC LIMIT 1").first();
ok(row.reason.includes('gửi “Đã ổn lại” tắt') && row.reason.includes('nhắc lỗi (giờ) 6 → 3') && row.reason.includes('ví cần để ý ($) 45 → 50'), 'Nhật ký ghi đổi gì', row);
await expect(post(QT, '/system/bot/test', {}), 200, 'Gửi tin thử');
await expect(post(QT, '/system/bot/test', {}), 429, 'Gửi tin thử liên tiếp');
const item = (key, label, state, note, since) => ({key, label, state, note, at: Date.now() - 12 * 60_000, since});
const board = {at: Date.now() - 2 * 60_000, bot: {ok: true, group: 'Solsong Alert', name: 'SolsongsAlert_bot'}, groups: [
  {name: 'Trang web, thử như khách', every: '5 phút một lần', items: [item('home', 'Trang chủ', 'ok'), item('login', 'Đăng nhập', 'retry', 'trả về 522', Date.now() - 6e4), item('listen', 'Trang nghe và phát nhạc', 'ok')]},
  {name: 'Dịch vụ và key', every: '30 phút một lần', items: [item('gmail', 'Gửi email (Gmail)', 'bad', 'Gmail từ chối đăng nhập (535), kiểm tra App Password', Date.now() - 36e5), item('wallet', 'Ví RunningHub', 'warn', 'còn $12.40, nên nạp thêm', Date.now() - 72e5), item('openai', 'Viết lời qua OpenAI', 'ok')]},
  {name: 'Tạo thử một bài hát', every: '7:00 mỗi ngày', items: [{key: 'probe', label: 'Tạo thử một bài hát', state: 'wait', note: 'chưa chạy lần nào', at: null}]},
], events: [{at: Date.now() - 36e5, tone: 'bad', title: 'Lỗi: Gửi email (Gmail)', note: 'Gmail từ chối đăng nhập (535)'}, {at: Date.now() - 37e5, tone: 'info', title: 'Lên bản mới: 4693742 Joo Nguyen: Merge main into v1', note: 'Kiểm tra: 18/18 mục đạt'}, {at: Date.now() - 9e6, tone: 'ok', title: 'Đã ổn: Trang chủ', note: 'sau 6 phút'}]};
await blobs.put('health/board', JSON.stringify({...board, at: Date.now() - 60 * 60_000}));
ok((await get(QT, '/home')).json.alerts.filter(a => a.go).map(a => a.text).join() === 'Hệ thống tự kiểm tra đang không báo về.', 'Watchdog im lâu thì báo mất tín hiệu');
await blobs.put('health/board', JSON.stringify(board));
const sysAlerts = (await get(VH, '/home')).json.alerts.filter(a => a.go);
ok(sysAlerts.length === 2 && sysAlerts[0].tone === 'p1' && sysAlerts[0].text.includes('Gmail từ chối') && sysAlerts[1].text.includes('$12.40') && !JSON.stringify(sysAlerts).includes('522'), 'Trang chủ có dải lỗi và để ý, bỏ mục đang thử lại', sysAlerts);
ok(!(await get(CS, '/home')).json.alerts.some(a => a.go), 'Vai trò không có quyền thì không thấy');

// ── 4. Don ──
const list = (await get(QV, '/orders?f=undelivered')).json;
ok(list.rows.map(r => r.id).sort().join() === 'aaaa00000001,aaaa00000002', 'Đã trả chưa nhận đúng 2 đơn', list.rows.map(r => r.id));
ok((await get(QV, '/orders?p=acoustic')).json.total === 1 && (await get(QV, '/orders?pay=REVIEW_REQUIRED')).json.total === 1, 'Lọc theo gói và thanh toán');
ok((await get(QV, '/orders?q=SSA2')).json.rows[0]?.id === 'aaaa00000002', 'Tìm theo mã giao dịch');
ok((await get(QV, '/orders?q=khachhang')).json.total === 0, 'Không tìm được theo email');
ok((await get(VH, '/orders')).json.total === 0, 'VH chưa được giao thì không thấy đơn');
await expect(get(VH, '/orders/aaaa00000001'), 404, 'VH mở đơn ngoài phạm vi');
await expect(get(VH, '/orders/khongcodau'), 404, 'VH mở đơn không tồn tại');
const vhId = (await get(QT, '/staff')).json.find(s => s.email === VH.email).id;
await expect(post(QV, '/orders/aaaa00000001/assign', {staffId: vhId, note: 'thu lại acoustic'}), 200, 'QV giao đơn');
const d = (await expect(get(VH, '/orders/aaaa00000001'), 200, 'VH mở đơn được giao')).json;
ok(d.versions.some(v => v.name === 'Bản acoustic' && v.cells[0].text === 'Lỗi'), 'Chi tiết hiện acoustic lỗi', d.versions);
ok(d.customer === 'kh•••@ex•••.com', 'Email khách đã che', d.customer);
await expect(post(VH, '/orders/aaaa00000001/resend'), 200, 'VH gửi lại email giao');
await expect(post(VH, '/orders/aaaa00000001/resend'), 429, 'Gửi lại lần hai trong 10 phút');
{ // Email giao bai chua toi khach: noi ly do da phan nhom, khong lo loi goc hay dia chi
  const kv = await mf.getKVNamespace('BLOBS');
  const bad = [
    ['mail00000001', 'failed', 'SMTP rejected command (535) 5.7.8 BIMAT_SMTP khachhang@example.com', 5, 'Gmail từ chối đăng nhập', 'Hộp thư gửi của Solsong', 'đã dừng'],
    ['mail00000002', 'pending', 'SMTP rejected command (550) 5.1.1 BIMAT_SMTP', 2, 'Địa chỉ của khách không nhận được thư', 'Địa chỉ của khách', 'máy còn tự gửi lại'],
    ['mail00000003', 'unconfigured', 'Gmail SMTP chưa được cấu hình', 0, 'Chưa cấu hình hộp thư gửi', 'Hộp thư gửi của Solsong', 'Chưa gửi lần nào'],
    ['mail00000004', 'failed', 'SMTP rejected command (550) 5.4.5 BIMAT_SMTP', 5, 'Hộp thư gửi hết lượt trong ngày', 'Hộp thư gửi của Solsong', 'đã dừng'],
    ['mail00000005', 'failed', 'SMTP server closed the connection', 5, 'Mất kết nối tới Gmail', 'Đường gửi qua Gmail', 'đã dừng'],
  ];
  for (const [id, email_status, email_error, email_attempts] of bad) await order(id, {email_status, email_error, email_attempts});
  await order('mail0000000a', {email_status: 'sent'});
  await order('mail0000000b', {email_status: 'pending'});
  await order('mail0000000c', {email_status: 'failed', email_error: 'x', owner_email: 'watchdog@solsong.invalid'});
  await kv.put('health/mail', JSON.stringify({v: '', at: Date.now(), error: null}));
  const l = await get(QV, '/orders?f=mail');
  // aaaa00000001 vua bam gui lai o tren, may thu chua co hop thu nen cung nam o day
  ok(l.json.rows.map(r => r.id).sort().join() === ['aaaa00000001', ...bad.map(b => b[0])].join() && l.json.total === bad.length + 1, 'Lọc đơn chưa gửi được email', l.json.rows);
  ok(bad.every(b => l.json.rows.find(r => r.id === b[0])?.mail === b[4]), 'Danh sách nói lý do email lỗi', l.json.rows.map(r => r.mail));
  for (const [id, , , , why, fault, tried] of bad) {
    const r = await get(QV, `/orders/${id}`);
    const m = r.json.mailIssue;
    ok(m?.why.startsWith(why) && m.fault.startsWith(fault) && m.tried.includes(tried) && m.box.text === 'Đang gửi được', `Thẻ email: ${why}`, m);
    ok(!/BIMAT_SMTP|khachhang@example/.test(r.text + l.text), 'Không lộ lỗi gốc của Gmail');
  }
  await kv.put('health/mail', JSON.stringify({v: '', at: Date.now(), error: '(535)'}));
  ok((await get(QV, '/orders/mail00000001')).json.mailIssue.box.tone === 'bad', 'Hộp thư gửi đang lỗi thì nói rõ');
  ok((await get(QV, '/orders/mail0000000a')).json.mailIssue === null && (await get(QV, '/orders?f=all')).json.rows.filter(r => /^mail0000000[abc]/.test(r.id)).every(r => r.mail === null || r.id.endsWith('c')), 'Đơn gửi được thì không có thẻ');
  await pay('SSMAIL', 'mail00000001', ['song'], 'PENDING');
  const fin = (await get(TC1, '/orders/mail00000001')).json;
  ok(fin.mailIssue === null && fin.mail === null, 'TC không thấy phần email');
  await exec("DELETE FROM payment_items WHERE payment_id = 'p-SSMAIL'");
  await exec("DELETE FROM payment_attempts WHERE payment_id = 'p-SSMAIL'");
  await exec("DELETE FROM orders WHERE id LIKE 'mail%'");
  await kv.delete('health/mail');
}
const tcView = (await get(TC1, '/orders/aaaa00000001')).json;
ok(tcView.versions.length === 0 && tcView.make === null, 'TC chỉ thấy phần đối soát');

// ── 4b. Loai don, han giao, noi dung khach nhap ──
const ids = async (who, q) => (await get(who, `/orders?${q}`)).json.rows.map(r => r.id).sort().join();
ok((await ids(QV, 'k=video')) === 'aaaa00sing01' && !(await ids(QV, 'k=music')).includes('sing01'), 'Lọc Video và Music Only');
ok((await ids(QV, 'due=late')) === 'aaaa00000001,aaaa00000009,aaaa00sing01', 'Quá hạn: acoustic chưa có, bài chưa xong, video quá 60 phút', await ids(QV, 'due=late'));
ok((await ids(QV, `a=${vhId}`)) === 'aaaa00000001' && !(await ids(QV, 'a=none')).includes('aaaa00000001'), 'Lọc theo người phụ trách');
ok((await get(QV, '/orders?q=aaaa00sing01')).json.rows[0].state.text === 'Video chờ duyệt', 'Danh sách ghi video đang chờ duyệt');
const file = await get(QV, '/orders/export?k=video');
ok(file.headers.get('content-type').startsWith('text/csv') && file.text.split('\r\n').length === 2 && file.text.includes('aaaa00sing01,') && !file.text.includes('@'), 'CSV đúng bộ lọc, không có email', file.text);
ok((await get(TC1, '/orders/export')).text.includes('Đã thu') && !/chờ duyệt|Lỗi/.test((await get(TC1, '/orders/export')).text), 'CSV của TC không có trạng thái sản xuất');
const dSing = (await get(QV, '/orders/aaaa00sing01')).json;
ok(JSON.stringify(dSing.wish) === JSON.stringify([['Dịp', 'Tết'], ['Phong cách', 'Ballad Việt'], ['Giọng hát', 'Giọng nữ']]) && dSing.cost.video === 3.6 && dSing.kind === 'video', 'Chi tiết đơn: lựa chọn của khách, chi phí', dSing);
ok((await get(TC1, '/orders/aaaa00sing01')).json.cost === null && !(await get(TC1, '/orders/aaaa00sing01')).json.can.reveal, 'TC không thấy chi phí và nội dung khách nhập');
const shown = await expect(post(QV, '/orders/aaaa00sing01/reveal'), 200, 'QV mở nội dung khách nhập');
ok(shown.text.includes('TENRIENG') && shown.text.includes('KYNIEMRIENG') && !shown.text.includes('@'), 'Mở ra thấy tên và kỷ niệm, không có email', shown.text);
await expect(post(VH, '/orders/aaaa00sing01/reveal'), 404, 'VH không mở được đơn chưa giao cho mình');
ok((await db.prepare("SELECT COUNT(*) AS n FROM staff_audit WHERE perm = 'U02' AND target = 'aaaa00sing01' AND result = 'allow'").first()).n === 1, 'Mở nội dung khách có vết trong nhật ký');

// ── 4c. San xuat, kiem duyet ──
const lanes = Object.fromEntries((await get(QV, '/make')).json.lanes.map(l => [l.name, l.jobs.map(j => j.id).sort().join()]));
ok(lanes['Tạo nhạc'] === 'aaaa00000005,aaaa00000009' && lanes['Thu acoustic'] === 'aaaa00000001' && lanes['Quay video'] === '' && lanes['Chờ kiểm duyệt'] === 'aaaa00sing01', 'Bảng công đoạn xếp đúng cột', lanes);
ok((await get(VH, '/make')).json.lanes.flatMap(l => l.jobs).map(j => j.id).join() === 'aaaa00000001', 'VH chỉ thấy đơn được giao');
const wait = (await get(QV, '/review')).json;
ok(wait.length === 1 && wait[0].clips.map(x => x.n).join() === '2,3' && Math.abs(wait[0].reshootUsd - 2.4) < 0.01 && wait[0].videoUrl, 'Hàng chờ duyệt ghi đúng đoạn và tiền quay lại', wait);
ok((await get(QV, '/home')).json.tasks.some(t => t.tag === 'Kiểm duyệt' && t.title === 'aaaa00sing01'), 'Video chờ duyệt hiện ở việc cần làm');
await expect(get(VH, '/review/aaaa00sing01/video'), 404, 'VH không xem được video ngoài phạm vi');
await expect(get(CS, '/review/aaaa00sing01/video'), 403, 'CS không xem video chờ duyệt');
ok((await get(QV, '/review/aaaa00sing01/video')).status === 200, 'QV xem video chờ duyệt');
await expect(post(QV, '/review/aaaa00sing01', {how: 'xoa'}), 400, 'Quyết định lạ');
await expect(post(QV, '/review/aaaa00000001', {how: 'ok'}), 409, 'Duyệt đơn không chờ duyệt');
await expect(post(QV, '/review/aaaa00sing01', {how: 'ok'}), 200, 'Giao video cho khách');
const after = JSON.parse((await db.prepare("SELECT sing_video s FROM orders WHERE id = 'aaaa00sing01'").first()).s);
ok(after.shoot.cams[1].clip.passed && !after.shoot.review && ['save', 'ready'].includes(after.shoot.stage), 'Duyệt rồi thì đi tiếp, không giữ lại lần nữa', after.shoot);
await expect(post(QV, '/review/aaaa00sing01', {how: 'ok'}), 409, 'Duyệt lần hai');
// Quay lai: chi bo cac doan bi nghi, giu doan tot, xoa ban ghep cu
await order('aaaa00sing02', {owner_email: null, sing_video: JSON.stringify(sing)});
await blobs.put('singmp4/aaaa00sing02/jobgiu/0', new Uint8Array(6));
await expect(post(QV, '/review/aaaa00sing02', {how: 'reshoot'}), 200, 'Quay lại đoạn nghi lỗi');
const redo = JSON.parse((await db.prepare("SELECT sing_video s FROM orders WHERE id = 'aaaa00sing02'").first()).s);
ok(redo.shoot.cams.map(x => !!x.clip).join() === 'true,false,false' && redo.shoot.jobId !== 'jobgiu' && !redo.file && !(await blobs.get('singmp4/aaaa00sing02/jobgiu/0')), 'Quay lại giữ đoạn tốt, bỏ đoạn nghi và bản ghép cũ', redo.shoot);
await db.prepare("DELETE FROM orders WHERE id = 'aaaa00sing02'").run();
const files = (await get(QV, '/files?q=aaaa00hai002')).json.rows;
ok(files.length === 2 && files[0].size === 2_800_000 && files[0].inUse && files[1].size === null, 'Tệp: có dung lượng khi đã ghi, không thì để trống', files);

// ── 4d. Khach hang ──
const cust = (await post(CS, '/customers/search', {})).json;
ok(cust.total === 2 && cust.rows.every(r => r.ref && r.email.includes('•')), 'Danh sách khách, email che, khách cũ được cấp mã', cust);
ok(cust.rows.find(r => r.ref === KH).group === 'back' && cust.rows.find(r => r.ref === KH).paidOrders === 2 && cust.rows.find(r => r.ref === KH).total === 149000 * 2 + 499000, 'Khách trả từ hai đơn là quay lại', cust.rows);
ok((await post(CS, '/customers/search', {group: 'none'})).json.total === 0 && (await post(CS, '/customers/search', {status: 'locked'})).json.total === 0, 'Lọc nhóm và trạng thái');
ok((await post(CS, '/customers/search', {q: ' KhachHai@example.com '})).json.rows[0]?.ref === KH && (await post(CS, '/customers/search', {q: '090 123 4567'})).json.rows[0]?.ref === KH && (await post(CS, '/customers/search', {q: 'khachhai'})).json.total === 0, 'Tìm đúng email hoặc số điện thoại, không gợi ý');
const prof = await get(CS, `/customers/${KH}`);
ok(prof.json.orders.length === 2 && prof.json.payments.length === 3 && prof.json.phone === '090•••567' && !/khachhai@|0901234567/.test(prof.text) && prof.json.orders.every(o => !o.open), 'Hồ sơ khách: lịch sử đủ, liên hệ che, CS không mở được đơn ngoài vụ việc', prof.json);
ok((await post(CS, `/customers/${KH}/reveal`, {what: 'phone'})).json.value === '0901234567' && (await post(RT1, `/customers/${KH}/reveal`, {what: 'email'})).json.value === 'khachhai@example.com', 'Bấm Hiện thì thấy liên hệ');
await expect(get(CS, '/customers/khongco'), 404, 'Khách không tồn tại');
await expect(post(CS, `/customers/${KH}/lock`, {lock: true, reason: 'x'}), 400, 'Khoá thiếu lý do');
await expect(post(CS, `/customers/${KH}/lock`, {lock: true, reason: 'gửi từ khachhai@example.com'}), 400, 'Lý do không được chứa email');
const lk = await expect(post(CS, `/customers/${KH}/lock`, {lock: true, reason: 'Nghi dùng thẻ gian lận'}), 200, 'Khoá khách');
ok(lk.json.locked && lk.json.lock.reason === 'Nghi dùng thẻ gian lận' && !(await db.prepare("SELECT 1 FROM sessions WHERE email = 'khachhai@example.com'").first()), 'Khoá thì mất phiên đăng nhập', lk.json);
await expect(post(CS, `/customers/${KH}/lock`, {lock: true, reason: 'khoá lần nữa'}), 409, 'Khoá hai lần');
await ins('login_codes', {email: 'khachhai@example.com', code_hash: createHash('sha256').update('khachhai@example.com:123456').digest('hex'), sent_at: now, expires_at: Date.now() + 6e5, sends_today: 1, day: '2026-01-01'});
const tryIn = async () => { const r = await mf.dispatchFetch('http://localhost/api/auth/verify', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({email: 'khachhai@example.com', code: '123456'})}); return {status: r.status, text: await r.text()}; };
const shut = await tryIn();
ok(shut.status === 400 && shut.text.includes('đang bị khoá'), 'Khách bị khoá không đăng nhập được', shut);
await expect(post(RT1, `/customers/${KH}/lock`, {lock: false, reason: 'Đã xác minh lại'}), 200, 'Mở khoá khách');
ok((await tryIn()).status === 200, 'Mở khoá thì đăng nhập lại được');

// ── 4e. So tong, tien, AI ──
const top = (await get(DH, '/home?days=30')).json;
ok(top.overview.orders.video === 1 && top.overview.orders.paid === 8 && top.overview.customers.returning === 2 && top.overview.money.revenue > 0 && top.blocks.length === 0, 'Tổng quan của DH', top.overview);
const qvTop = (await get(QV, '/home')).json.overview;
ok(qvTop.orders && !qvTop.money && (await get(VH, '/home')).json.overview.orders === null, 'QV không thấy tiền, VH không thấy số tổng');
const money = (await get(TC1, '/money?days=30')).json;
ok(money.revenue === top.overview.money.revenue && money.products.reduce((n, p) => n + p.vnd, 0) === money.revenue && money.ai.find(a => a.label === 'Viết lời, soát ảnh').usd === 0.4 && money.ai.find(a => a.label === 'Quay video bạn hát').usd === 3.6, 'Kết quả tài chính khớp tổng quan và từng dịch vụ', money);
for (const [by, n] of [['day', 14], ['month', 12], ['quarter', 8]]) {
  const st = (await get(QV, `/stats?by=${by}`)).json;
  ok(st.series.length === n && st.series.reduce((a, x) => a + x.vnd, 0) === money.revenue && new Set(st.series.map(x => x.label)).size === n, `Báo cáo theo ${by} đủ cột, đúng tổng`, st.series);
}
const st = (await get(QV, '/stats')).json;
ok(st.funnel.ready >= st.funnel.clicked && st.funnel.clicked === st.funnel.paid + 1 && st.speed.songMs === 112_000, 'Phễu và thời gian tạo bài', st);
ok((await get(QV, '/costs?days=30')).json[0].id === 'aaaa00sing01', 'Đơn tốn nhất đứng đầu');
const ai = await get(QT, '/ai?days=30');
const cur = ai.json.keys.filter(k => k.current);
ok(ai.json.keys.length === 3 && cur.length === 2 && cur.find(k => k.provider === 'OpenAI').period === 0.4 && cur.find(k => k.provider === 'RunningHub').lines[0].calls === 3, 'Chi tiêu tách theo từng key', ai.json.keys);
ok(ai.json.keys.find(k => !k.current).period === 0 && ai.json.keys.find(k => !k.current).total === 1.5, 'Key trước vẫn giữ tổng riêng');
ok(!/key-thu/.test(ai.text) && !ai.text.includes(tagOf('rh-key-thu')), 'Không lộ key hay dấu vân tay của key');

// ── 5. Tra soat ──
gateway = '91';
ok(/không có giao dịch/.test((await post(TC1, '/pay/SSA4/query')).json.text), 'QueryDr mã 91');
{ // giao dich gia lap cua ban thu: danh dau ro, khong tra soat, khong hoan
  const calls = gatewayCalls.length;
  await expect(post(TC1, '/pay/SSGIAL/query'), 409, 'Không tra soát giao dịch giả lập');
  await expect(post(TC1, '/refunds', {ref: 'SSGIAL', amount: 149000, reason: 'thử hoàn giả lập', customerAt: now, basisAt: now}), 409, 'Không lập hoàn cho giao dịch giả lập');
  ok(gatewayCalls.length === calls, 'Giao dịch giả lập không gọi cổng VNPAY');
  const row = (await get(TC1, '/pay?f=paid')).json.rows?.find(r => r.ref === 'SSGIAL');
  ok(!row || (row.issue === 'Giao dịch giả lập (bản thử)' && row.refundable === 0), 'Bảng thanh toán ghi rõ giao dịch giả lập', row);
}
gateway = 'timeout';
ok((await post(TC1, '/pay/SSA4/query')).json.settled === false, 'QueryDr lỗi mạng không ghi thu');
gateway = '00';
ok((await post(TC1, '/pay/SSA4/query')).json.settled === true, 'QueryDr thành công ghi thu');
ok((await db.prepare("SELECT status FROM payment_attempts WHERE txn_ref = 'SSA4'").first()).status === 'PAID' && !!(await db.prepare("SELECT 1 FROM entitlements WHERE order_id = 'aaaa00000004'").first()), 'Ghi thu kèm cấp quyền');
await expect(post(TC1, '/pay/KHONGCO/query'), 404, 'QueryDr mã lạ');

// ── 6. Hoan tien ──
const delegate = async (target, perm, limitVnd) => {
  await expect(post(QT, '/approvals', {kind: 'delegate', target, perm, limitVnd, expiresAt: Date.now() + 30 * DAY, reason: 'theo phân công'}), 200, `Đề nghị ủy quyền ${perm}`);
  await expect(approve(x => x.kind === 'delegate' && x.target === target), 200, `Duyệt ủy quyền ${perm}`);
};
await expect(post(QT, '/approvals', {kind: 'delegate', target: CS.email, perm: 'F06', limitVnd: 1, expiresAt: Date.now() + DAY, reason: 'thử sai vai trò'}), 400, 'Ủy quyền hoàn cho CS');
const mk = async (ref, amount, who = TC1) => (await expect(post(who, '/refunds', {ref, amount, reason: 'Thu trùng cùng đơn', customerAt: now - 3 * 3600_000, basisAt: now - 5 * 3600_000}), 200, `Lập hoàn ${ref}`)).json;
await expect(post(TC1, '/refunds', {ref: 'SSA6B', amount: 149001, reason: 'Thu trùng cùng đơn'}), 409, 'Hoàn quá số đã thu');
let r1 = await mk('SSA6B', 149000);
ok(r1.window.tone === 'ok' && !r1.can.decide, 'Trong 6 giờ, người lập không có nút duyệt', r1);
await expect(post(TC2, '/refunds', {ref: 'SSA6B', amount: 1000, reason: 'Thu trùng cùng đơn'}), 409, 'Đề nghị thứ hai cùng giao dịch');
await expect(post(TC2, `/refunds/${r1.id}/decide`, {decision: 'approve', version: 1}), 403, 'Duyệt khi chưa có ủy quyền');
await delegate(TC2.email, 'F06', 200000);
await delegate(TC1.email, 'F06', 200000);
await delegate(TC3.email, 'F07', 200000);
await expect(post(TC1, `/refunds/${r1.id}/decide`, {decision: 'approve', version: 1}), 403, 'Người lập có ủy quyền vẫn không tự duyệt');
await expect(post(TC3, `/refunds/${r1.id}/send`), 409, 'Gửi lệnh khi chưa duyệt');
await expect(post(TC2, `/refunds/${r1.id}/decide`, {decision: 'approve', version: 1}), 200, 'Người khác duyệt');
r1 = (await expect(call(TC1, 'PUT', `/refunds/${r1.id}`, {version: 1, amount: 149000, reason: 'Thu trùng, đã đối chiếu lại'}), 200, 'Sửa sau duyệt')).json;
ok(r1.status === 'pending' && r1.version === 2, 'Sửa thì phê duyệt cũ mất hiệu lực');
await expect(post(TC2, `/refunds/${r1.id}/decide`, {decision: 'approve', version: 1}), 409, 'Duyệt bản cũ');
await expect(post(TC2, `/refunds/${r1.id}/decide`, {decision: 'approve', version: 2}), 200, 'Duyệt bản mới');
gatewayCalls.length = 0;
const both = await Promise.all([post(TC3, `/refunds/${r1.id}/send`), post(TC3, `/refunds/${r1.id}/send`), post(TC3, `/refunds/${r1.id}/send`)]);
ok(gatewayCalls.length === 1 && both.filter(r => r.status === 200).length === 1, 'Ba lần bấm cùng lúc chỉ gửi một lệnh', [gatewayCalls.length, both.map(r => r.status)]);
ok(gatewayCalls[0].vnp_TransactionType === '02' && Number(gatewayCalls[0].vnp_Amount) === 14900000, 'Hoàn toàn phần loại 02');
const status = async ref => (await db.prepare('SELECT status FROM payment_attempts WHERE txn_ref = ?').bind(ref).first()).status;
ok((await status('SSA6B')) === 'REFUND_PENDING' && (await db.prepare('SELECT status FROM refund_requests WHERE id = ?').bind(r1.id).first()).status === 'sent', 'Đã gửi lệnh chưa phải đã hoàn');
await expect(post(TC1, `/refunds/${r1.id}/confirm`, {outcome: 'done', evidence: ''}), 400, 'Xác nhận thiếu bằng chứng');
await expect(post(TC1, `/refunds/${r1.id}/confirm`, {outcome: 'done', evidence: 'Sao kê FT123'}), 200, 'Xác nhận đã hoàn');
ok((await status('SSA6B')) === 'REFUNDED', 'Giao dịch chuyển REFUNDED');
// mot phan, tran tien, cong khong tra loi
const r2 = await mk('SSA7', 248000);
await expect(post(TC2, `/refunds/${r2.id}/decide`, {decision: 'approve', version: 1}), 403, 'Vượt trần ủy quyền');
await call(TC1, 'PUT', `/refunds/${r2.id}`, {version: 1, amount: 99000, reason: 'Chỉ hoàn gói tải'});
await expect(post(TC2, `/refunds/${r2.id}/decide`, {decision: 'approve', version: 2}), 200, 'Duyệt trong trần');
gateway = 'timeout';
ok((await post(TC3, `/refunds/${r2.id}/send`)).json.status === 'unknown', 'Cổng không trả lời → chưa rõ');
await expect(post(TC3, `/refunds/${r2.id}/send`), 409, 'Không gửi lại khi chưa rõ');
await expect(post(TC1, `/refunds/${r2.id}/confirm`, {outcome: 'done', evidence: 'Tra soát xác nhận'}), 200, 'Xác nhận khoản một phần');
ok((await status('SSA7')) === 'PARTIALLY_REFUNDED', 'Hoàn một phần');
await expect(post(TC1, '/refunds', {ref: 'SSA7', amount: 149001, reason: 'Vượt phần còn lại'}), 409, 'Tổng hoàn vượt số đã thu');
// cong tu choi co chu ky -> tra lai trang thai cu
const r3 = await mk('SSA3', 149000);
await post(TC2, `/refunds/${r3.id}/decide`, {decision: 'approve', version: 1});
gateway = '95';
ok((await post(TC3, `/refunds/${r3.id}/send`)).json.status === 'failed' && (await status('SSA3')) === 'PAID', 'Cổng từ chối → thất bại, khoản thu về như cũ');
const pv = (await get(TC1, '/pay?f=check')).json;
ok(pv.kpis.refunded === 248000 && pv.kpis.net === pv.kpis.gross - 248000, 'Số hoàn khớp', pv.kpis);

// ── 7. Khieu nai ──
await expect(get(CS, '/claims/KN-261221-CCCC'), 404, 'CS mở vụ của RT');
ok(!(await get(CS, '/claims/KN-261221-AAAA')).text.includes('NOIDUNG_KN'), 'Chưa nhận thì không thấy nội dung');
await expect(get(CS, '/claims/KN-261221-AAAA/files/0'), 403, 'Chưa nhận thì không mở ảnh');
const race = await Promise.all([post(CS, '/claims/KN-261221-AAAA/take'), post(CS2, '/claims/KN-261221-AAAA/take')]);
ok(race.filter(r => r.status === 200).length === 1, 'Hai người nhận cùng lúc chỉ một được', race.map(r => r.status));
const [own, other] = race[0].status === 200 ? [CS, CS2] : [CS2, CS];
ok((await get(own, '/claims/KN-261221-AAAA')).text.includes('NOIDUNG_KN'), 'Người phụ trách thấy nội dung');
await expect(get(other, '/claims/KN-261221-AAAA'), 404, 'CS khác không thấy vụ việc');
await expect(get(own, '/claims/KN-261221-AAAA/files/0'), 200, 'Người phụ trách mở ảnh');
ok(!(await get(QV, '/claims/KN-261221-AAAA')).text.includes('NOIDUNG_KN'), 'QV không thấy nội dung');
await expect(get(own, '/orders/aaaa00000001'), 200, 'CS xem đơn gắn với vụ việc');
await expect(get(own, '/orders/aaaa00000003'), 404, 'CS xem đơn khác');
await expect(get(TC1, '/claims/KN-261221-AAAA'), 404, 'TC chưa được chuyển thì không thấy');
const act = (w, b) => post(w, '/claims/KN-261221-AAAA/act', b);
await expect(act(own, {type: 'note', text: 'GHICHU_NOIBO'}), 200, 'Ghi chú');
ok((await act(own, {type: 'reply', text: 'Solsong đang xử lý ạ'})).json.firstReplyAt === null, 'Email chưa gửi được thì chưa tính là đã trả lời');
await expect(act(own, {type: 'transfer', to: 'TC', text: 'Tra soát giúp giao dịch'}), 200, 'Chuyển TC');
const tcClaim = await get(TC1, '/claims/KN-261221-AAAA');
ok(tcClaim.status === 200 && !/NOIDUNG_KN|GHICHU_NOIBO/.test(tcClaim.text), 'TC chỉ thấy phần được chuyển');
await expect(act(own, {type: 'close', result: 'Đã giải quyết'}), 409, 'Đóng khi đang chờ TC');
await expect(act(TC1, {type: 'result', text: 'Đã thu một lần'}), 200, 'TC trả kết quả');
await expect(act(own, {type: 'close', result: 'Bịa ra'}), 400, 'Đóng với kết quả lạ');
await expect(act(own, {type: 'close', result: 'Đã giải quyết'}), 200, 'Đóng vụ việc');
await expect(post(CS2, '/claims/KN-261221-BBBB/take'), 200, 'Nhận vụ khác');
await expect(post(CS2, '/claims/KN-261221-BBBB/act', {type: 'transfer', to: 'RT', text: 'Liên quan bản quyền'}), 200, 'Chuyển RT');
await expect(get(CS2, '/claims/KN-261221-BBBB'), 404, 'Chuyển xong thì hết quyền xem');
await expect(get(RT1, '/claims/KN-261221-BBBB'), 200, 'RT thấy vụ được chuyển');

// ── 8. Go bai ──
ok((await get(RT1, '/reports')).json[0].listenUrl.endsWith('/s/nghecongkhai'), 'RT có link nghe');
await expect(post(RT1, '/approvals', {kind: 'song_hide', target: 'aaaa00000003', reason: 'không bị báo cáo'}), 404, 'Gỡ bài không bị báo cáo');
await expect(post(RT1, '/approvals', {kind: 'song_hide', target: 'aaaa00000008', reason: 'vi phạm bản quyền'}), 200, 'Đề nghị gỡ');
await delegate(RT1.email, 'C09');
await delegate(RT2.email, 'C09');
await expect(approve(x => x.kind === 'song_hide', RT1), 403, 'Người đề nghị tự duyệt gỡ');
await expect(approve(x => x.kind === 'song_hide', RT2), 200, 'Người thứ hai duyệt gỡ');
ok(!!(await db.prepare("SELECT removed_at FROM orders WHERE id = 'aaaa00000008'").first()).removed_at, 'Bài đã gỡ');
ok((await get(RT1, '/reports')).json[0].listenUrl === null, 'Đã gỡ thì không còn link');

// ── 8b. Quan tri cao nhat (AD): moi quyen, nhung van khong tu duyet viec minh lap ──
await expect(post(QT, '/approvals', {kind: 'invite', target: 'ad@staff.test', name: 'Nhân viên AD', role: 'AD', reason: 'quản trị cao nhất'}), 200, 'Mời AD');
await expect(approve(x => x.target === 'ad@staff.test'), 200, 'DH duyệt AD');
const AD = await login('ad@staff.test', 'AD');
for (const path of [...Object.keys(READ), '/approvals', '/orders/aaaa00000003', '/claims/KN-261221-CCCC']) await expect(get(AD, path), 200, `AD GET ${path}`);
const adHome = (await get(AD, '/home?days=30')).json;
ok(adHome.overview.orders && adHome.overview.money && adHome.overview.customers && adHome.tasks.length > 0, 'AD trang chủ đủ số tổng và việc', adHome);
ok((await get(AD, '/orders')).json.total === (await get(QV, '/orders')).json.total, 'AD thấy mọi đơn');
const adClaim = await get(AD, '/claims/KN-261221-CCCC');
ok(adClaim.json.can.take && !adClaim.text.includes('NOIDUNG_KN'), 'AD chưa nhận thì chưa thấy nội dung khiếu nại');
await expect(get(AD, '/claims/KN-261221-CCCC/files/0'), 403, 'AD chưa nhận thì không mở ảnh');
const adTook = await expect(post(AD, '/claims/KN-261221-CCCC/take'), 200, 'AD nhận vụ của RT');
ok(adTook.json.team === 'RT' && adTook.text.includes('NOIDUNG_KN'), 'AD nhận rồi thì thấy nội dung, vụ vẫn thuộc RT');
await expect(post(AD, '/claims/KN-261221-CCCC/act', {type: 'transfer', to: 'TC', text: 'Tra soát giúp giao dịch'}), 200, 'AD chuyển TC');
await expect(post(AD, '/claims/KN-261221-CCCC/act', {type: 'result', text: 'Đã tra soát xong'}), 200, 'AD trả kết quả thay TC');
gateway = '00';
gatewayCalls.length = 0;
let a1 = await mk('SSA6A', 149000, AD);
ok(!a1.can.decide, 'AD lập hoàn thì không có nút duyệt');
await expect(post(AD, `/refunds/${a1.id}/decide`, {decision: 'approve', version: 1}), 403, 'AD tự duyệt hoàn');
await expect(post(TC2, `/refunds/${a1.id}/decide`, {decision: 'approve', version: 1}), 200, 'Người khác duyệt hoàn của AD');
await call(AD, 'PUT', `/refunds/${a1.id}`, {version: 1, amount: 100000, reason: 'Sửa lại sau khi đã duyệt'});
await expect(post(AD, `/refunds/${a1.id}/decide`, {decision: 'approve', version: 2}), 403, 'AD sửa rồi tự duyệt');
await expect(post(AD, `/refunds/${a1.id}/send`), 409, 'AD gửi lệnh khi chưa duyệt lại');
await expect(post(TC2, `/refunds/${a1.id}/decide`, {decision: 'reject', version: 2, reason: 'không hoàn nữa'}), 200, 'Từ chối hoàn của AD');
const a2 = await mk('SSA1', 198000);
await expect(post(AD, `/refunds/${a2.id}/decide`, {decision: 'approve', version: 1}), 200, 'AD duyệt hoàn người khác lập, không cần ủy quyền hay trần');
await expect(post(AD, `/refunds/${a2.id}/send`), 403, 'AD duyệt rồi thì không tự gửi lệnh');
ok(gatewayCalls.length === 0, 'Chưa có lệnh hoàn nào tới cổng', gatewayCalls.length);
await expect(post(AD, '/approvals', {kind: 'role', target: 'ad@staff.test', role: 'QT', reason: 'tự đổi vai trò'}), 403, 'AD tự đổi vai trò');
await expect(post(AD, '/approvals', {kind: 'invite', target: 'ad2@staff.test', name: 'Nhân viên hai', role: 'AD', reason: 'thêm người nữa'}), 200, 'AD đề nghị thêm AD');
await expect(approve(x => x.target === 'ad2@staff.test', AD), 403, 'AD tự duyệt đề nghị của mình');
await expect(approve(x => x.target === 'ad2@staff.test', DH, 'reject', 'chưa cần thêm'), 200, 'DH từ chối');
await expect(post(QT, '/approvals', {kind: 'invite', target: 'cs3@staff.test', name: 'Nhân viên CS3', role: 'CS', reason: 'nhân sự mới'}), 200, 'QT mời thêm');
await expect(approve(x => x.target === 'cs3@staff.test', AD), 200, 'AD duyệt đề nghị của QT, không cần ủy quyền');
await expect(post(AD, `/staff/${(await get(AD, '/staff')).json.find(x => x.self).id}`, {action: 'lock', reason: 'tự khoá mình'}), 403, 'AD tự khoá');
ok((await get(AD, '/audit')).json.rows.some(r => !r.perm.startsWith('A0') && r.perm !== 'LOGIN'), 'AD xem hết nhật ký');
ok(/'AD', 'invited'/.test(bootstrapSql({qt: 'a@x.vn|A', dh: 'b@x.vn|B', ad: 'c@x.vn|C'})) && !/'AD'/.test(bootstrapSql({qt: 'a@x.vn|A', dh: 'b@x.vn|B'})), 'Bootstrap tạo AD khi được yêu cầu');
ok((() => { try { bootstrapSql({qt: 'a@x.vn|A', dh: 'b@x.vn|B', ad: 'b@x.vn|B'}); return false; } catch { return true; } })(), 'Bootstrap: AD trùng người khác thì từ chối');

// ── 8c. Dot 2: xu ly don ──
const O = id => db.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first();
const ANS = {occ: 'tet', genre: 'ballad', voice: 'female', name: 'x', tempo: 'vua', mood: 'cam_dong', decade: '2020s', inst: 'auto', lyricsMode: 'write', rel: '', memories: '', qualities: '', email: ''};
let sunoCalls = 0;
suno = () => { sunoCalls++; return MfResponse.json({taskId: 'task-chay-lai', status: 'QUEUED'}); };
await order('aaaa00rerun1', {stage: 'failed', error: 'Suno lỗi: 500', lyrics: JSON.stringify({title: 'x', sections: [{name: 'Verse 1', kind: 'verse', lines: ['mot', 'hai']}]}), takes: null, ready_at: null, answers: JSON.stringify(ANS), brief: JSON.stringify({voice: 'female'})});
const twice = await Promise.all([post(QV, '/orders/aaaa00rerun1/rerun'), post(QV, '/orders/aaaa00rerun1/rerun')]);
ok(twice.filter(r => r.status === 200).length === 1 && sunoCalls === 1, 'Bấm chạy lại hai lần chỉ gửi một việc', [twice.map(r => [r.status, r.text.slice(0, 200)]), sunoCalls]);
let o1 = await O('aaaa00rerun1');
ok(o1.stage === 'producer' && o1.rh_task_id === 'task-chay-lai' && o1.reruns === 1 && o1.error === null, 'Chạy lại đúng bước tạo nhạc', o1);
await db.prepare("UPDATE orders SET stage = 'failed', error = 'x', rerun_at = 1 WHERE id = 'aaaa00rerun1'").run();
suno = () => MfResponse.json({errorCode: '416', errorMessage: 'insufficient balance BIMAT'}, {status: 400});
await expect(post(QV, '/orders/aaaa00rerun1/rerun'), 409, 'Ví hết tiền thì báo, không chạy');
o1 = await O('aaaa00rerun1');
ok(o1.stage === 'failed' && o1.reruns === 1, 'Gửi hỏng thì không mất lượt chạy lại', o1);
suno = null;
await expect(post(QV, '/orders/aaaa00000003/rerun'), 409, 'Không chạy lại đơn không lỗi');
await order('aaaa00rerun2', {stage: 'failed', error: 'x', lyrics: null, tags: null, takes: null, ready_at: null});
await expect(post(QV, '/orders/aaaa00rerun2/rerun'), 200, 'Chưa có lời thì viết lại từ đầu');
ok((await O('aaaa00rerun2')).stage === 'lyrics', 'Về bước viết lời');
// Tang luot
const g = await expect(post(QV, '/orders/aaaa00000003/gift'), 200, 'Tặng lượt tạo lại');
ok(g.json.regensMax === 3 && g.json.can.gift, 'Đơn có thêm một lượt', g.json);
ok((await Promise.all([1, 2, 3].map(() => post(QV, '/orders/aaaa00000003/gift')))).filter(r => r.status === 200).length >= 1, 'Tặng cùng lúc không lỗi');
for (let i = 0; i < 6; i++) await post(QV, '/orders/aaaa00000003/gift');
ok((await O('aaaa00000003')).bonus_regens === 5, 'Mỗi đơn tặng tối đa 5 lượt');
await expect(post(QV, '/orders/aaaa00rerun1/gift'), 409, 'Không tặng cho bài chưa xong');
// Huy
await expect(post(QV, '/orders/aaaa00rerun1/cancel', {reason: 'x'}), 400, 'Huỷ thiếu lý do');
await expect(post(QV, '/orders/aaaa00rerun1/cancel', {reason: 'khách khachhang@example.com xin huỷ'}), 400, 'Lý do huỷ không được có email');
await expect(post(QV, '/orders/aaaa00000003/cancel', {reason: 'khách xin huỷ'}), 409, 'Đơn đã giao đủ thì không huỷ');
const cx = await expect(post(QV, '/orders/aaaa00rerun1/cancel', {reason: 'khách xin huỷ'}), 200, 'Huỷ đơn chưa trả tiền');
ok(cx.json.state.text === 'Đã huỷ' && cx.json.cancelled.reason === 'khách xin huỷ' && !cx.json.can.rerun && !cx.json.can.cancel, 'Đơn đã huỷ', cx.json.can);
await expect(post(QV, '/orders/aaaa00rerun1/rerun'), 409, 'Đơn huỷ rồi không chạy lại được');
ok((await get(QV, '/orders?f=cancelled')).json.rows.map(r => r.id).join() === 'aaaa00rerun1' && !(await get(QV, '/orders?f=failed')).json.rows.some(r => r.id === 'aaaa00rerun1'), 'Lọc đơn đã huỷ, không còn tính là đơn lỗi');
await order('aaaa00cancel', {stage: 'producer', ready_at: null, takes: null}); await pay('SSCANCEL', 'aaaa00cancel', ['song'], 'PAID', {}, []);
await expect(post(QV, '/orders/aaaa00cancel/cancel', {reason: 'khách trả nhầm đơn'}), 200, 'Huỷ đơn đã trả tiền');
const hr = await db.prepare("SELECT r.* FROM refund_requests r JOIN payment_attempts p ON p.payment_id = r.payment_id WHERE p.txn_ref = 'SSCANCEL'").all();
ok(hr.results.length === 1 && hr.results[0].status === 'pending' && hr.results[0].amount_vnd === 149000 && (await status('SSCANCEL')) === 'PAID', 'Huỷ chỉ lập đề nghị hoàn, chưa trả tiền', hr.results);
ok((await get(QV, '/orders?f=undelivered')).json.rows.some(r => r.id === 'aaaa00cancel'), 'Chưa hoàn xong thì vẫn nằm trong việc nợ khách');

// ── 8c2. Xoa, khoi phuc, xoa han ──
{
  const kv = await mf.getKVNamespace('BLOBS');
  const T = () => db.prepare('SELECT * FROM trash ORDER BY at DESC, rowid DESC').all().then(r => r.results);
  const keys = async id => (await Promise.all(['audio', 'cover', 'singmp4', 'singclip', 'slide', 'slidemp4'].map(p => kv.list({prefix: `${p}/${id}/`})))).flatMap(r => r.keys.map(k => k.name)).sort();
  const jobs = {clip: 'clipcu', mp4: 'jobcu', slide: 'slcu'};
  const sing = (o = {}) => JSON.stringify({gen: 1, active: false, photos: 1, submits: 3, reshoots: 1, onShare: true, cost: 3.6, file: {jobId: jobs.mp4, size: 4, parts: 1, dur: 5, start: 0, end: 5}, shoot: {stage: 'ready', cams: []}, ...o});
  const slides = JSON.stringify({cfg: {photos: [{id: 'anhcu'}]}, videos: {'9:16': {ratio: '9:16', status: 'ready', file: {jobId: jobs.slide, size: 4, parts: 1, dur: 5, photoCount: 1, version: 1}}}});
  const make = async (id, o = {}) => {
    await order(id, {owner_email: 'khachba@example.com', title: `BAICUA_${id}`, brief: JSON.stringify({name: 'x', relText: '', occText: '', memories: [], qualities: []}), lyrics: JSON.stringify({title: 'x', sections: [{name: 'Verse 1', kind: 'verse', lines: ['mot']}]}), answers: JSON.stringify({...ANS, email: 'khachhang@example.com'}), takes: JSON.stringify([{audioUrl: `/api/media/audio/${id}/0`, coverUrl: `/api/media/cover/${id}/0`, durationSec: 118}, {audioUrl: `/api/media/audio/${id}/1`, coverUrl: null, durationSec: 118}]), sing_video: sing(), slideshow: slides, ...o});
    for (const [k, type] of [[`audio/${id}/0`, 'audio/mpeg'], [`audio/${id}/1`, 'audio/mpeg'], [`cover/${id}/0`, 'image/png'], [`singmp4/${id}/${jobs.mp4}/0`, ''], [`singclip/${id}/${jobs.clip}/0`, ''], [`slide/${id}/anhcu`, ''], [`slidemp4/${id}/${jobs.slide}/0`, '']]) await kv.put(k, new Uint8Array([1, 2, 3, 4]), {metadata: {contentType: type}});
  };
  const pub = (path, token) => mf.dispatchFetch(`http://localhost${path}`, {headers: token ? {'X-Order-Token': token} : {}});
  // Khoa cac don dang do de cron chi don thung rac, khong goi nha cung cap
  const cron = async () => { await db.prepare("UPDATE orders SET busy_until = 9000000000000 WHERE stage IN ('lyrics','producer','voice','ready') AND busy_until IS NULL").run(); const w = await mf.getWorker(); await w.scheduled({cron: '* * * * *', scheduledTime: new Date(Date.UTC(2026, 11, 25, 1, 10))}); await db.prepare('UPDATE orders SET busy_until = NULL WHERE busy_until = 9000000000000').run(); };
  await make('aaaatrash001', {unlocked_at: now - 9e6, chosen: 0}); await pay('SSTRASH1', 'aaaatrash001', ['song'], 'PAID');
  await make('aaaatrash002');
  // Quyen: chi AD
  for (const [role, who] of Object.entries(one)) {
    for (const p of ['/trash', '/orders/aaaatrash001/cover', '/orders/aaaatrash001/audio/0', '/orders/aaaatrash001/clip/sing']) await expect(get(who, p), 403, `${role} GET ${p}`);
    await expect(post(who, '/trash', {ids: ['aaaatrash002'], what: 'all', reason: 'thử quyền xoá'}), 403, `${role} không xoá được`);
    await expect(post(who, '/trash/x/restore', {}), 403, `${role} không khôi phục được`);
  }
  ok(!/BAICUA_/.test((await get(QV, '/orders?q=aaaatrash001')).text + (await get(QV, '/orders/aaaatrash001')).text), 'Vai trò khác không thấy tên bài');
  const l1 = (await get(AD, '/orders?q=aaaatrash001')).json.rows[0];
  ok(l1.song.title === 'BAICUA_aaaatrash001' && l1.song.cover && l1.song.takes === 2 && l1.song.sec === 118 && l1.song.videos.join() === 'sing,9:16', 'AD thấy tên, ảnh bìa, số bản, video', l1.song);
  // Nghe, xem
  const cov = await expect(get(AD, '/orders/aaaatrash001/cover'), 200, 'Ảnh bìa');
  ok(cov.headers.get('content-type') === 'image/png' && /no-store/.test(cov.headers.get('cache-control')), 'Ảnh bìa không lưu cache');
  const part = await call(AD, 'GET', '/orders/aaaatrash001/audio/0', null, {Range: 'bytes=1-2'});
  ok(part.status === 206 && part.headers.get('content-range') === 'bytes 1-2/4' && part.text.length === 2, 'Nghe theo khoảng', [part.status, part.headers.get('content-range')]);
  await expect(get(AD, '/orders/aaaatrash001/audio/0'), 200, 'Nghe bài');
  await expect(get(AD, '/orders/aaaatrash001/audio/7'), 404, 'Bản không có');
  await expect(get(AD, '/orders/aaaatrash001/clip/sing'), 200, 'Xem video bạn hát');
  await expect(get(AD, '/orders/aaaatrash001/clip/9x16'), 200, 'Xem video ảnh');
  await expect(get(AD, '/orders/aaaatrash001/clip/16x9'), 404, 'Khung hình không có');
  ok((await db.prepare("SELECT COUNT(*) AS n FROM staff_audit WHERE target = 'aaaatrash001' AND action IN ('Nghe bài','Xem video') AND result = 'allow'").first()).n === 3, 'Mỗi lần mở nghe, xem ghi một dòng nhật ký');
  // Dieu kien xoa
  await expect(post(AD, '/trash', {ids: ['aaaatrash001'], what: 'all', reason: 'x'}), 400, 'Xoá thiếu lý do');
  await expect(post(AD, '/trash', {ids: [], what: 'all', reason: 'dọn bài thử'}), 400, 'Chưa chọn đơn');
  await expect(post(AD, '/trash', {ids: ['aaaatrash001'], reason: 'dọn bài thử'}), 400, 'Chưa nói xoá gì');
  await expect(post(AD, '/trash', {ids: ['aaaatrash001'], what: 'all', reason: 'dọn bài thử'}), 409, 'Đơn đã trả tiền phải xác nhận');
  await order('aaaatrash003', {stage: 'producer', takes: null, ready_at: null});
  await make('aaaatrash004', {sing_video: sing({active: true, shoot: {stage: 'shoot', cams: []}})});
  await make('aaaatrash005'); await pay('SSTRASH5', 'aaaatrash005', ['song'], 'PENDING', {expires_at: Date.now() + 600_000});
  await make('aaaatrash006', {sing_video: null, slideshow: null});
  const skip = (await post(AD, '/trash', {ids: ['aaaatrash003', 'aaaatrash004', 'aaaatrash005', 'khongco1'], what: 'all', reason: 'dọn bài thử'})).json;
  ok(skip.done === 0 && skip.skipped.length === 4, 'Không xoá đơn đang chạy, đang thanh toán, không có', skip);
  ok((await post(AD, '/trash', {ids: ['aaaatrash006'], what: 'video', reason: 'dọn bài thử'})).json.skipped[0].why === 'không có video', 'Đơn không có video thì không xoá video');
  // Xoa ca bai
  const share = 'BIMATaaaatrash001', tok = 'BIMAT_TOKENaaaatrash001';
  ok((await pub(`/api/s/${share}`)).status === 200 && (await pub('/api/orders/aaaatrash001', tok)).status === 200, 'Trước khi xoá khách nghe được');
  const media = (await (await pub(`/api/s/${share}`)).json()).audioUrl;
  ok((await pub(media)).status === 200, 'Link nhạc chạy');
  const two = await Promise.all([1, 2].map(() => post(AD, '/trash', {ids: ['aaaatrash001'], what: 'all', reason: 'dọn bài thử', paidOk: true})));
  ok(two.reduce((n, r) => n + r.json.done, 0) === 1 && (await T()).length === 1, 'Bấm xoá hai lần chỉ xoá một', two.map(r => r.json));
  ok((await pub(`/api/s/${share}`)).status === 410 && (await pub('/api/orders/aaaatrash001', tok)).status === 404 && (await pub(media)).status === 403, 'Xoá xong khách không nghe được', [(await pub(`/api/s/${share}`)).status, (await pub('/api/orders/aaaatrash001', tok)).status, (await pub(media)).status]);
  ok(!(await get(AD, '/orders')).json.rows.some(r => r.id === 'aaaatrash001') && (await get(QV, '/orders?q=aaaatrash001')).json.rows[0].state.text === 'Đã xoá', 'Không còn trong danh sách, tìm mã thì ghi đã xoá');
  await expect(get(AD, '/orders/aaaatrash001'), 200, 'Mở chi tiết đơn đã xoá');
  await expect(get(AD, '/orders/aaaatrash001/audio/0'), 404, 'Đơn đã xoá không nghe được');
  await expect(get(AD, '/orders/aaaatrash001/cover'), 200, 'Mục đã xoá vẫn có ảnh bìa để nhận ra');
  await expect(post(QV, '/orders/aaaatrash001/reveal'), 409, 'Đơn đã xoá không mở nội dung');
  const bin = (await get(AD, '/trash')).json.rows;
  ok(bin.length === 1 && bin[0].song.title === 'BAICUA_aaaatrash001' && Math.abs(bin[0].purgeAt - Date.now() - 7 * DAY) < 60_000, 'Có trong mục đã xoá', bin);
  await cron();
  ok((await keys('aaaatrash001')).length === 7, 'Chưa quá hạn thì tệp còn nguyên');
  await expect(post(AD, `/trash/${bin[0].id}/restore`), 200, 'Khôi phục');
  await expect(post(AD, `/trash/${bin[0].id}/restore`), 409, 'Khôi phục lần hai');
  ok((await pub(`/api/s/${share}`)).status === 200 && (await O('aaaatrash001')).stage === 'ready', 'Khôi phục xong khách nghe lại được');
  // Chi video
  await expect(post(AD, '/trash', {ids: ['aaaatrash001'], what: 'video', reason: 'dọn bài thử', paidOk: true}), 200, 'Xoá chỉ video');
  let v1 = await O('aaaatrash001');
  ok(v1.stage === 'ready' && !v1.slideshow && !JSON.parse(v1.sing_video).file && JSON.parse(v1.sing_video).submits === 3 && JSON.parse(v1.sing_video).cost === 3.6, 'Bài còn, video mất, giữ số lượt và chi phí', v1.sing_video);
  await expect(post(AD, `/trash/${(await T())[0].id}/restore`), 200, 'Khôi phục video');
  v1 = await O('aaaatrash001');
  ok(v1.sing_video === sing() && v1.slideshow === slides, 'Video về như cũ');
  await post(AD, '/trash', {ids: ['aaaatrash001'], what: 'video', reason: 'dọn bài thử', paidOk: true});
  // Khach lam video moi sau khi xoa
  await db.prepare('UPDATE orders SET sing_video = ? WHERE id = ?').bind(sing({file: {jobId: 'jobmoi', size: 4, parts: 1, dur: 5, start: 0, end: 5}}), 'aaaatrash001').run();
  await kv.put('singmp4/aaaatrash001/jobmoi/0', 'x');
  await expect(post(AD, `/trash/${(await T())[0].id}/restore`), 409, 'Khách làm video mới thì không ghi đè');
  await db.prepare('UPDATE trash SET purge_at = 1 WHERE restored_at IS NULL').run();
  await cron();
  ok((await keys('aaaatrash001')).join() === 'audio/aaaatrash001/0,audio/aaaatrash001/1,cover/aaaatrash001/0,singmp4/aaaatrash001/jobmoi/0', 'Xoá hẳn video cũ, giữ nhạc và video mới', await keys('aaaatrash001'));
  // Xoa han ca bai: don co va khong co giao dich
  await post(AD, '/trash', {ids: ['aaaatrash001', 'aaaatrash002'], what: 'all', reason: 'dọn bài thử', paidOk: true});
  await db.prepare('UPDATE trash SET purge_at = 1 WHERE restored_at IS NULL AND purged_at IS NULL').run();
  await cron();
  for (const id of ['aaaatrash001', 'aaaatrash002']) {
    const r = await O(id);
    ok((await keys(id)).length === 0 && r && r.stage === 'deleted' && !r.title && !r.lyrics && !r.owner_email && !r.share_code && !r.slideshow && r.answers === '{}' && JSON.parse(r.sing_video).cost === 3.6, `${id} xoá hẳn, giữ dòng và chi phí`, r);
  }
  ok((await status('SSTRASH1')) === 'PAID' && (await T()).every(r => r.data === null) && !(await get(AD, '/trash')).json.rows.length, 'Dòng thu tiền còn, thùng rác trống');
  await expect(get(AD, '/orders/aaaatrash001'), 200, 'Chi tiết đơn đã xoá hẳn vẫn mở được');
  // Don dep de cac buoc sau khong lech so
  await db.prepare("DELETE FROM orders WHERE id IN ('aaaatrash003','aaaatrash004','aaaatrash006')").run();
}

// ── 8d. Dot 2: sua san pham, dong yeu cau, cham diem ──
await claim('KN-261221-DDDD', {order_id: 'aaaa00hai002'});
const own2 = await expect(post(CS, '/claims/KN-261221-DDDD/take'), 200, 'CS nhận vụ sửa sản phẩm');
ok(own2.json.can.gift && own2.json.can.redo, 'Người phụ trách thấy hai nút sửa sản phẩm', own2.json.can);
await expect(post(CS, '/orders/aaaa00hai002/gift'), 200, 'CS tặng lượt cho đơn của vụ mình giữ');
await expect(post(CS, '/orders/aaaa00000002/gift'), 404, 'CS không tặng cho đơn ngoài vụ');
await expect(post(CS, '/claims/KN-261221-DDDD/act', {type: 'redo', text: 'Sửa lời câu hai'}), 200, 'Chuyển vận hành');
await expect(post(CS, '/claims/KN-261221-DDDD/act', {type: 'redo', text: 'Sửa lời câu hai'}), 409, 'Chuyển hai lần');
ok((await get(QV, '/orders?f=redo')).json.rows.map(r => r.state.text).join() === 'Cần làm lại', 'Đơn vào hàng chờ làm lại');
await expect(post(QV, '/orders/aaaa00hai002/redo-done'), 200, 'Vận hành làm xong');
await expect(post(QV, '/claims/KN-261221-DDDD/act', {type: 'result', text: 'Đã sửa xong lời'}), 200, 'Trả kết quả cho CS');
await expect(post(CS, '/claims/KN-261221-DDDD/act', {type: 'close', result: 'Đã giải quyết'}), 200, 'Đóng vụ');
const tok = (await db.prepare("SELECT rate_token t FROM claims WHERE id = 'KN-261221-DDDD'").first()).t;
const rate = (t, o) => mf.dispatchFetch(`http://localhost/danh-gia/${t}`, o);
const form = d => ({method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body: `diem=${d}`});
const pg = await rate(tok);
const pgText = await pg.text();
ok(pg.status === 200 && !/KN-|NOIDUNG|@example/.test(pgText) && (await db.prepare("SELECT rating r FROM claims WHERE id = 'KN-261221-DDDD'").first()).r === null, 'Mở link đánh giá: không lộ gì, chưa tính điểm');
ok((await rate(tok, form(9))).status === 404 && (await rate('0'.repeat(32))).status === 404 && (await rate(tok, form(4))).status === 200, 'Chấm điểm hợp lệ mới ghi');
const perf = (await get(QV, '/claims/perf?days=30')).json;
ok(perf.rating === 4 && perf.rated === 1 && perf.staff.some(x => x.rated === 1 && x.closed >= 1), 'Hiệu suất có điểm hài lòng', perf);
await expect(post(CS, '/claims/KN-261221-DDDD/act', {type: 'reopen'}), 200, 'Mở lại');
ok((await rate(tok)).status === 404, 'Mở lại vụ thì link đánh giá hết dùng');

// ── 8e. Dot 2: chi phi, doi soat, ngan sach, luot goi ──
const month = hdate(Date.now()).slice(0, 7);
const putBill = (w, b) => call(w, 'PUT', '/bills', b);
for (const [role, who] of Object.entries(one)) if (role !== 'TC') await expect(putBill(who, {month, item: 'modal', amount: 1}), 403, `${role} nhập chi phí`);
await expect(putBill(TC1, {month, item: 'la', amount: 1}), 400, 'Khoản lạ');
for (const amount of [-1, 'x', undefined]) await expect(putBill(TC1, {month, item: 'modal', amount}), 400, `Số tiền ${amount}`);
await expect(putBill(TC1, {month: '2099-01', item: 'modal', amount: 1}), 400, 'Tháng sau này');
const m0 = (await get(TC1, '/money?days=1')).json;
ok(m0.fixed.find(f => f.label === 'Nhân sự').vnd === null, 'Chưa nhập thì ghi chưa nhập', m0.fixed);
await expect(putBill(TC1, {month, item: 'staff', amount: 31_000_000, note: 'bảng lương'}), 200, 'Nhập nhân sự');
await expect(putBill(TC1, {month, item: 'staff', amount: 0}), 200, 'Sửa về 0');
await expect(putBill(TC1, {month, item: 'staff', amount: 31_000_000}), 200, 'Nhập lại');
const dim = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).getUTCDate();
const m1 = (await get(TC1, '/money?days=1')).json;
ok(Math.abs(m1.fixed.find(f => f.label === 'Nhân sự').vnd - 31_000_000 / dim) < 2, 'Chi phí tháng chia đều theo ngày', m1.fixed);
const aud = (await get(S.KT, '/audit?f=change')).json.rows.find(r => r.action === 'Nhập chi phí Nhân sự');
ok(aud.from === '0₫' && aud.to.startsWith('31'), 'Nhật ký ghi trước và sau', aud);
const paidNow = (await db.prepare("SELECT txn_ref r, amount_vnd a, COALESCE(provider_transaction_no LIKE 'GIALAP%', 0) s FROM payment_attempts WHERE paid_at >= ?").bind(Date.parse(`${month}-01T00:00:00+07:00`)).all()).results;
const real = paidNow.filter(p => !p.s);
const rec = await expect(post(TC1, '/recon', {month, rows: [...real.slice(2).map(p => ({ref: p.r, amount: p.a})), {ref: real[1].r, amount: real[1].a + 1000}, {ref: 'LAHOAC1', amount: 5000}]}), 200, 'Đối soát tệp');
ok(rec.json.run.match.n === real.length - 2 && rec.json.run.noVnp.rows[0].ref === real[0].r && rec.json.run.noVnp.n === 1 && rec.json.run.noUs.n === 1 && rec.json.run.diff.n === 1 && rec.json.run.sim === paidNow.length - real.length, 'Chia đúng bốn nhóm', rec.json.run);
await expect(post(TC1, '/recon', {month, rows: [{ref: 'x', amount: 1}]}), 400, 'Dòng hỏng');
const rep = await get(TC1, `/bills/report?month=${month}`);
ok(/Doanh thu/.test(rep.text) && /Lợi nhuận tạm tính/.test(rep.text) && /Nhân sự/.test(rep.text), 'Báo cáo tháng', rep.text);
for (const [role, who] of Object.entries(one)) if (role !== 'QT') await expect(call(who, 'PUT', '/budget', {budget: 1, walletLow: 45, walletEmpty: 15}), 403, `${role} đổi ngân sách`);
await expect(call(QT, 'PUT', '/budget', {budget: null, walletLow: 45, walletEmpty: 15}), 400, 'Ngân sách trống');
ok((await expect(call(QT, 'PUT', '/budget', {budget: 300, walletLow: 45, walletEmpty: 15}), 200, 'Đổi ngân sách')).json.budget === 300 && (await get(QT, '/system/bot')).json.settings.budget === 300 && (await get(QT, '/system/bot')).json.settings.remindBad === 3, 'Lưu cùng chỗ với cài đặt bot, không mất mục khác');
for (const [okk, ms] of [[1, 1000], [1, 3000], [1, 9000], [0, 500]]) await ins('api_calls', {id: `c${ms}`, at: now, provider: 'openai', kind: 'whisper', ok: okk, ms, usd: 0.01, tokens: 0, error: okk ? null : 'quá giờ'});
const cr = (await get(QT, '/calls')).json.rows.find(r => r.name.startsWith('OpenAI ·') && r.errors.length);
ok(cr.calls === 4 && cr.fails === 1 && cr.midMs === 3000 && cr.errors[0] === 'quá giờ (1)', 'Lượt gọi: tỷ lệ lỗi, thời gian giữa', cr);
{ // Luot bot tu do tach dong rieng; muc ngan sach noi tien gom nhung gi va lech bao nhieu so voi muc key
  await ins('api_spend', {day: hdate(now), provider: 'openai', key_tag: tagOf('oa-key-thu'), kind: 'probe', calls: 132, usd: 0.01, tokens_in: 1, tokens_out: 1});
  const mine = (await get(QT, '/ai?days=7')).json.keys.find(k => k.current && k.provider === 'OpenAI');
  ok(mine.lines.some(l => l.label.startsWith('Bot tự kiểm tra') && l.calls === 132) && mine.lines.find(l => l.label === 'Viết lời, soát ảnh').calls === 5, 'Lượt bot tách khỏi lượt dùng thật', mine);
  const b = (await get(QT, '/budget')).json;
  ok(Math.abs(b.parts.reduce((n, p) => n + p.usd, 0) - b.spent) < 1e-9 && b.parts.some(p => p.label === 'Bot tự kiểm tra') && b.parts.every((p, i) => !i || p.usd <= b.parts[i - 1].usd), 'Ngân sách: các khoản cộng lại đúng tổng', b);
  // So key co tu thang truoc: khong noi la ghi thieu
  ok(b.gap === null, 'Sổ key có từ tháng trước thì không ghi chú lệch', b.gap);
  if (hdate(now).slice(8) !== '01') {
    const keep = (await db.prepare('SELECT * FROM api_spend').all()).results;
    await exec(`DELETE FROM api_spend WHERE day < '${hdate(now)}'`);
    const g = (await get(QT, '/budget')).json;
    const book = (await db.prepare('SELECT SUM(usd) AS usd FROM api_spend').first()).usd;
    ok(g.gap?.since === hdate(now) && Math.abs(g.gap.usd - (g.spent - book)) < 1e-9, 'Ghi giữa tháng: nói rõ lệch bao nhiêu', g);
    await exec('DELETE FROM api_spend');
    for (const r of keep) await ins('api_spend', r);
  }
}
const sunoRow = (await get(QT, '/calls')).json;
ok(sunoRow.rows.some(r => r.name.startsWith('RunningHub') && r.errors.some(e => e.startsWith('hết tiền'))) && !JSON.stringify(sunoRow).includes('BIMAT'), 'Lần gửi hỏng được ghi, chỉ giữ nhóm lỗi', sunoRow);
const st2 = (await get(QV, '/stats?by=month')).json;
ok(st2.profit.find(p => p.label === 'Video bạn hát').aiUsd === 3.6 && st2.profit.find(p => p.label === 'Tải chất lượng cao').aiUsd === 0 && st2.ai.usd > 0, 'Lãi theo sản phẩm', st2.profit);

// ── 8f. Dot 2: bat thuong ──
const csId = (await get(QT, '/staff')).json.find(x => x.email === CS.email).id;
for (let i = 0; i < 10; i++) await ins('staff_audit', {id: `odd${i}`, at: Date.now(), staff_id: csId, staff_name: 'x', role: 'CS', perm: 'U02', action: 'Hiện email', target: `khach${i}`, result: 'allow'});
await post(CS, `/customers/${KH}/reveal`, {what: 'phone'});
await post(CS, `/customers/${KH}/reveal`, {what: 'phone'});
await new Promise(r => setTimeout(r, 300));
let al = (await get(QT, '/alerts')).json.filter(x => x.what.includes('khách'));
ok(al.length === 1 && al[0].what.includes('11 khách') && al[0].canLock && !al[0].seen, 'Mở nhiều khách thì có đúng một cảnh báo', al);
ok((await get(QT, '/home')).json.tasks.some(t => t.go === 'alerts'), 'Cảnh báo hiện ở việc cần làm');
await ins('staff_alerts', {id: 'tu-minh', at: Date.now(), kind: 'codes', staff_id: (await get(QT, '/staff')).json.find(x => x.self).id, detail: 'Nhập sai mã'});
await expect(post(QT, '/alerts/tu-minh', {how: 'seen'}), 403, 'Không tự bỏ cảnh báo về mình');
await expect(post(S.KT, '/alerts/tu-minh', {how: 'seen'}), 200, 'Người khác xem được');
await expect(post(QT, `/alerts/${al[0].id}`, {how: 'lock'}), 200, 'Khoá phiên');
await expect(get(CS, '/me'), 401, 'Khoá phiên thì bị đăng xuất');
await expect(post(QT, `/alerts/${al[0].id}`, {how: 'seen'}), 409, 'Xử lý hai lần');
Object.assign(CS, await login(CS.email, 'CS'));

// ── 9. Thu hoi co hieu luc ngay ──
const staff = (await get(QT, '/staff')).json;
const idOf = w => staff.find(s => s.email === w.email).id;
const dl = staff.find(s => s.email === TC2.email).delegations[0].id;
await expect(post(QT, `/staff/${idOf(TC2)}`, {action: 'delegation', delegationId: dl, reason: 'hết việc'}), 200, 'Thu ủy quyền');
await expect(post(TC2, `/refunds/${r3.id}/decide`, {decision: 'approve', version: 1}), 403, 'Hết ủy quyền thì không duyệt được');
await expect(post(QT, `/staff/${idOf(QT)}`, {action: 'lock', reason: 'tự khoá'}), 403, 'QT tự khoá');
await expect(post(QT, `/staff/${idOf(CS2)}`, {action: 'lock', reason: 'nghỉ việc'}), 200, 'Khoá tài khoản');
await expect(get(CS2, '/me'), 401, 'Khoá xong phiên chết ngay');
await expect(post(QT, '/approvals', {kind: 'role', target: VH.email, role: 'CS', reason: 'chuyển phòng'}), 200, 'Đề nghị đổi vai trò');
await expect(approve(x => x.kind === 'role'), 200, 'Duyệt đổi vai trò');
await expect(get(VH, '/me'), 401, 'Đổi vai trò thì phiên cũ hết hiệu lực');
ok(!(await db.prepare('SELECT 1 FROM order_assignments').first()), 'Đơn đang giữ về hàng chờ');
await db.prepare("UPDATE staff_sessions SET expires_at = 1 WHERE staff_id = ?").bind(idOf(KT)).run();
await expect(get(KT, '/me'), 401, 'Phiên hết hạn');
S.KT = await login(KT.email, 'KT');

// ── 10. Nhat ky, ro ri ──
ok(await db.prepare("UPDATE staff_audit SET action = 'x'").run().then(() => false, () => true), 'Nhật ký không sửa được');
ok(await db.prepare('DELETE FROM staff_audit').run().then(() => false, () => true), 'Nhật ký không xoá được');
const denied = (await get(S.KT, '/audit?f=deny')).json.rows;
ok(denied.length > 20 && denied.every(r => !r.ok), 'Nhật ký có lượt bị từ chối');
ok((await get(QT, '/audit')).json.rows.every(r => r.perm === 'LOGIN' || r.perm.startsWith('A0')), 'QT chỉ thấy nhật ký truy cập');
for (const [role, who] of Object.entries({...one, KT: S.KT, VH: null, CS: own.cookie === CS2.cookie ? null : CS})) if (who) await expect(get(who, '/home?days=30'), 200, `${role} trang chủ`);
// Quan tri cao nhat duoc thay ten bai (O11), chi trong danh sach don, chi tiet don va muc da xoa
const leak = seen.filter(s => /BIMAT|khachhang@example/.test(s.who === 'AD' && /^\/(orders|trash)/.test(s.path) ? s.text.replaceAll('"title":"BIMAT_TEN"', '') : s.text));
ok(!leak.length, 'Không trả lời nào lộ nội dung khách', leak.slice(0, 3).map(l => [l.who, l.path, l.text.match(/.{30}(BIMAT|khachhang@example).{20}/)?.[0]]));
ok(seen.filter(s => s.text.includes('KHACHCU_HOTEN')).every(s => s.path.startsWith('/customers')) && !seen.some(s => /TENRIENG|KYNIEMRIENG|khachhai@/.test(s.text) && !s.path.endsWith('/reveal')), 'Tên khách chỉ ở mục khách hàng, nội dung và liên hệ chỉ khi bấm Hiện');
const log = JSON.stringify((await db.prepare('SELECT * FROM staff_audit').all()).results);
ok(!/BIMAT|NOIDUNG_KN|GHICHU|khachhang@example|khachhai@|TENRIENG|0901234567|KHACHCU/.test(log), 'Nhật ký không chứa nội dung khách');
ok(outside.length === 0, 'Không gọi dịch vụ ngoài', outside);

{ // Tang goi: khach dung duoc ngay, khong co giao dich, khong tinh doanh thu
  const kv = await mf.getKVNamespace('BLOBS');
  const id = 'aaaatang0001';
  const tok = {headers: {'x-order-token': 'TOKTANG'}};
  const pub = (path, o) => mf.dispatchFetch(`https://admin.test${path}`, o);
  const view = async () => (await pub(`/api/orders/${id}`, tok)).json();
  await order(id, {unlocked_at: now - 9e6, chosen: 0, owner_token: 'TOKTANG', takes: JSON.stringify([{audioUrl: `/api/media/audio/${id}/0`}]), brief: '{"name":"Lan"}', lyrics: '{"title":"T","sections":[]}'});
  await pay('SSTANG', id, ['song'], 'PAID');
  await kv.put(`audio/${id}/0`, new Uint8Array(20), {metadata: {contentType: 'audio/mpeg'}});
  const gift = (products, reason = 'hỗ trợ khách', who = QV, at = id) => post(who, `/orders/${at}/gift-pack`, {products, reason, mail: true});
  const money = async () => { const m = (await get(TC1, '/money?days=30')).json; return JSON.stringify([m.revenue, m.products]); };
  const rev = await money();
  const g0 = (await get(QV, `/orders/${id}`)).json;
  ok(g0.giftable.map(g => g.id).join() === 'download,karaoke,acoustic,slideshow' && g0.giftable.every(g => !g.no), 'Đơn chỉ có gói cơ bản: tặng được bốn gói', g0.giftable);
  ok((await pub(`/api/orders/${id}/mp3/0`)).status === 403 && !(await view()).dlPaid, 'Chưa tặng thì chưa tải được');
  await expect(gift([]), 400, 'Chưa chọn gói');
  await expect(gift(['sing']), 400, 'Không tặng Video bạn hát');
  await expect(gift(['download', 'song']), 400, 'Gói lạ lẫn vào thì từ chối cả lượt');
  await expect(gift(['download'], 'x'), 400, 'Thiếu lý do');
  await expect(gift(['download'], 'tặng a@b.com nhé'), 400, 'Lý do có email');
  await order('aaaatang0002');
  await expect(gift(['download'], undefined, QV, 'aaaatang0002'), 409, 'Khách chưa mua gói cơ bản');
  await expect(gift(['download'], undefined, QV, 'aaaa00000005'), 409, 'Bài chưa xong');
  const two = await Promise.all([gift(['download']), gift(['download'])]);
  ok(two.map(r => r.status).sort().join() === '200,409', 'Bấm hai lần chỉ tặng một', two.map(r => r.status));
  const g1 = (await get(QV, `/orders/${id}`)).json;
  ok(g1.versions[0].cells[1].text === 'Được tặng' && g1.states.some(s => s.label === 'Được tặng' && s.value === 'Tải chất lượng cao') && g1.giftable.find(g => g.id === 'download').no, 'Chi tiết ghi rõ là quà', g1.states);
  ok(g1.timeline.filter(t => t.text === 'Tặng gói: Tải về chất lượng cao. Lý do: hỗ trợ khách').length === 1 && !g1.timeline.some(t => t.text === 'Cấp quyền: Tải chất lượng cao'), 'Dòng thời gian có người tặng và lý do', g1.timeline);
  const v = await view();
  const mp3 = await pub(`/api/orders/${id}/mp3/0`);
  ok(v.dlPaid && v.gifts.join() === 'download' && !!v.takes[0].downloadUrl && mp3.status === 200, 'Khách tải được ngay', [v.gifts, v.takes[0], mp3.status]);
  ok((await pub(v.takes[0].downloadUrl)).status === 200, 'Link tải WAV mở được');
  suno = () => MfResponse.json({errorCode: '1', errorMessage: 'The model is currently busy'}, {status: 400});
  await expect(gift(['karaoke', 'acoustic', 'slideshow']), 200, 'Tặng ba gói một lần');
  const v2 = await view();
  ok(v2.karaokePaid && v2.slideshowPaid && v2.gifts.length === 4, 'Khách có đủ bốn gói', v2.gifts);
  const job = await db.prepare('SELECT payment_id, status FROM fulfillment_jobs WHERE order_id = ?').bind(id).all();
  ok(job.results.length === 1 && job.results[0].payment_id === 'p-SSTANG', 'Bản acoustic được xếp vào hàng thu', job.results);
  ok((await get(QV, `/orders/${id}`)).json.giftable.every(g => g.no), 'Hết gói để tặng');
  ok((await money()) === rev, 'Gói tặng không tính vào doanh thu', [rev, await money()]);
  ok((await db.prepare('SELECT COUNT(*) AS n FROM payment_attempts WHERE order_id = ?').bind(id).first()).n === 1, 'Không tạo giao dịch giả');
  ok((await get(TC1, `/orders/${id}`)).json.giftable === null, 'Tài chính không tặng được');
  suno = null;
}

console.log(fails.length ? `\n${fails.length} lỗi, ${pass} đạt` : `\nĐạt cả ${pass} kiểm tra`);
if (process.argv.includes('--serve')) {
  // Vai bai co anh bia, nhac, video de xem giao dien xoa
  const kv = await mf.getKVNamespace('BLOBS');
  const file = f => readFileSync(`public/${f}`);
  const mp4 = file('mock/sing.mp4');
  for (const [i, [t, occ, pic]] of [['Ngày mưa của mẹ', 'sinh_nhat', 'ngay_cua_me-s'], ['Tuổi mới rực rỡ', 'sinh_nhat', 'sinh_nhat-s'], ['Ngày mình về chung lối', 'tet', 'dam_cuoi-s'], ['Mười năm còn nhớ', 'tet', 'ky_niem-s']].entries()) {
    const id = `demoxoa0000${i + 1}`;
    await order(id, {created_at: now - i * 3600_000, title: t, owner_email: 'khachba@example.com', answers: JSON.stringify({...ANS, occ}), takes: JSON.stringify([0, 1].map(n => ({audioUrl: `/api/media/audio/${id}/${n}`, coverUrl: `/api/media/cover/${id}/${n}`, durationSec: 118}))),
      ...(i % 2 ? {} : {sing_video: JSON.stringify({gen: 0, active: false, photos: 1, submits: 3, reshoots: 0, onShare: false, cost: 3.6, file: {jobId: 'j', size: mp4.length, parts: 1, dur: 6, start: 0, end: 6}})})});
    for (const n of [0, 1]) {
      await kv.put(`audio/${id}/${n}`, file(`mock/take${n + 1}.mp3`), {metadata: {contentType: 'audio/mpeg'}});
      await kv.put(`cover/${id}/${n}`, file(`studio/${pic}.jpg`), {metadata: {contentType: 'image/jpeg'}});
    }
    if (!(i % 2)) await kv.put(`singmp4/${id}/j/0`, mp4);
    if (i === 2) await pay('SSDEMO3', id, ['song'], 'PAID');
  }
  for (const [i, e] of ['SMTP rejected command (535) 5.7.8', 'SMTP rejected command (550) 5.1.1'].entries()) await order(`demomail000${i + 1}`, {email_status: 'failed', email_error: e, email_attempts: 5});
  await kv.put('health/mail', JSON.stringify({v: '', at: Date.now() + 15 * 60_000, error: null}));
  await ins('api_calls', {id: 'cbusy', at: Date.now(), provider: 'runninghub', kind: 'stem', ok: 0, ms: null, usd: 0, tokens: 0, error: 'nhà cung cấp quá tải'});
  await db.prepare('UPDATE staff_login SET sent_at = 0, sends_today = 0').run();
  await db.prepare('UPDATE staff SET totp_step = 0').run();
  await exec(`INSERT INTO staff (id, email, name, role, status, created_at) VALUES ('nv_moi', 'moi@staff.test', 'Người mới', 'QV', 'invited', ${now});`);
  console.log(JSON.stringify(Object.fromEntries(Object.entries({...S, AD}).map(([k, w]) => [k, w.cookie]))));
  await mf.ready;
  console.log('Dang nhap thu lan dau: moi@staff.test. Cookie tung vai tro o tren.');
  console.log('Dang chay http://127.0.0.1:8787');
} else {
  await mf.dispose();
  process.exit(fails.length ? 1 : 0);
}
