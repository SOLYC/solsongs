// Kiem tra VNPAY theo APP_ENV / VNPAY_ENV, dung cau hinh that trong wrangler.jsonc voi secret gia.
// Miniflare, D1 rong tu migrations/, moi request ra ngoai bi chan.
//   node tools/payment_env_test.mjs
import assert from 'node:assert/strict';
import {execSync} from 'node:child_process';
import {createHash, createHmac} from 'node:crypto';
import {readdirSync, readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {convertV4MiniflareOptions, Miniflare, Response as MfResponse} from 'miniflare';
import {unstable_readConfig} from 'wrangler';
import {workerModules} from './worker_modules.mjs';

const SECRET = 'fake-vnpay-secret';
let passed = 0;
const check = (name, actual, expected) => { assert.deepEqual(actual, expected, name); passed++; };

// ── 1. paymentConfig: moi to hop ──
const bundled = await build({entryPoints: ['src/worker/payment.ts'], bundle: true, format: 'esm', write: false});
const {paymentConfig} = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const staging = {...unstable_readConfig({config: 'wrangler.jsonc', env: 'staging'}).vars, VNPAY_HASH_SECRET: SECRET};
const {PAYMENT_PAUSED: mainPaused, ...mainVars} = unstable_readConfig({config: 'wrangler.jsonc'}).vars;
// Cac muc duoi thu luong ban binh thuong; tam dung co muc rieng (7)
const main = {...mainVars, VNPAY_HASH_SECRET: SECRET};
check('wrangler staging vars', [staging.APP_ENV, staging.VNPAY_ENV, staging.PAYMENT_MOCK_ENABLED], ['staging', 'test', 'true']);
check('main has no simulated flag', main.PAYMENT_MOCK_ENABLED, undefined);
check('video sales on for staging and main', [staging.VIDEO_ENABLED, main.VIDEO_ENABLED], ['true', 'true']);

// Gia lap chi chay o staging
for (const appEnv of ['local', 'test', 'staging', 'production', undefined]) for (const vnpayEnv of ['test', 'production']) {
  check(`simulated APP_ENV=${appEnv} VNPAY_ENV=${vnpayEnv}`, paymentConfig({...staging, APP_ENV: appEnv, VNPAY_ENV: vnpayEnv}).simulated, appEnv === 'staging' && vnpayEnv === 'test');
}
check('main + flag', paymentConfig({...main, PAYMENT_MOCK_ENABLED: 'true'}).simulated, false);
check('staging, payment off', paymentConfig({...staging, PAYMENT_ENABLED: 'false'}).simulated, false);
check('staging, no flag', paymentConfig({...staging, PAYMENT_MOCK_ENABLED: undefined}).simulated, false);

const LEDGER = {local: 'local', test: 'test', staging: 'test', [undefined]: 'local'}; // khong dat APP_ENV = local (nhu truoc)
for (const appEnv of ['local', 'test', 'staging', 'production', 'STAGING', '', undefined]) {
  for (const vnpayEnv of ['test', 'production', 'staging', '', undefined]) {
    const r = paymentConfig({...staging, APP_ENV: appEnv, VNPAY_ENV: vnpayEnv});
    const ok = appEnv in LEDGER && (vnpayEnv === 'test' || vnpayEnv === undefined);
    const name = `APP_ENV=${appEnv} VNPAY_ENV=${vnpayEnv}`;
    check(name, [r.status, r.enabled, r.config !== null], ok ? ['READY', true, true] : ['CONFIG_REQUIRED', false, false]);
    if (ok) check(`${name} ledger`, r.environment, LEDGER[appEnv]);
  }
}
// Ban chinh: cong live, tien that
check('main vars', [main.APP_ENV, main.VNPAY_ENV, main.VNPAY_TMN_CODE, main.VNPAY_PAYMENT_URL], ['production', 'production', 'SOLSONG1', 'https://pay.vnpay.vn/vpcpay.html']);
check('main config', [paymentConfig(main).status, paymentConfig(main).gateway, paymentConfig(main).queryUrl], ['READY', 'live', '']);
check('staging gateway', paymentConfig(staging).gateway, 'sandbox');
for (const [name, o] of [
  ['sandbox url', {VNPAY_PAYMENT_URL: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html'}],
  ['no url', {VNPAY_PAYMENT_URL: undefined}],
  ['look-alike url', {VNPAY_PAYMENT_URL: 'https://pay.vnpay.vn.evil.com/vpcpay.html'}],
  ['APP_ENV test', {APP_ENV: 'test'}], ['APP_ENV local', {APP_ENV: 'local'}], ['VNPAY_ENV test', {VNPAY_ENV: 'test'}],
  ['no secret', {VNPAY_HASH_SECRET: undefined}],
]) check(`live, ${name}`, paymentConfig({...main, ...o}).status, 'CONFIG_REQUIRED');
check('live query url', paymentConfig({...main, VNPAY_QUERY_URL: 'https://merchant.vnpay.vn/x'}).queryUrl, 'https://merchant.vnpay.vn/x');
check('live query url, other host', paymentConfig({...main, VNPAY_QUERY_URL: 'https://vnpay.vn.evil.com/x'}).queryUrl, '');
for (const [name, o, status] of [
  ['live gateway', {VNPAY_PAYMENT_URL: 'https://pay.vnpay.vn/vpcpay.html'}, 'CONFIG_REQUIRED'],
  ['no secret', {VNPAY_HASH_SECRET: undefined}, 'CONFIG_REQUIRED'],
  ['callback on other host', {VNPAY_RETURN_URL: 'https://solsong.ai/api/payments/vnpay/return'}, 'CONFIG_REQUIRED'],
  ['payment off', {PAYMENT_ENABLED: 'false'}, 'DISABLED'],
]) check(`staging, ${name}`, paymentConfig({...staging, ...o}).status, status);

// ── 2. Worker voi bien cua staging: tao giao dich ghi duoc vao D1, Return URL chot don ──
const OUT = '.wrangler/payment-env-test';
execSync(`npx wrangler deploy --dry-run --env staging --outdir ${OUT}`, {stdio: 'pipe'});
const outside = [];
const options = bindings => convertV4MiniflareOptions({
  modules: workerModules(OUT), compatibilityDate: '2026-11-01',
  d1Databases: {DB: 'payment-env-test'}, kvNamespaces: ['BLOBS'], bindings,
  outboundService(req) { outside.push(req.url); return new MfResponse('blocked', {status: 599}); },
});
const start = bindings => new Miniflare(options(bindings));
async function prepare(mf) {
  const db = await mf.getD1Database('DB');
  for (const f of readdirSync('migrations').sort()) {
    const sql = `${readFileSync(`migrations/${f}`, 'utf8').replace(/--.*$/gm, '')};`;
    for (const s of sql.match(/\s*CREATE TRIGGER[\s\S]*?END;|[^;]+;/g) ?? []) if (!/^[;\s]*$/.test(s)) await db.prepare(s.trim()).run();
  }
  const now = Date.now();
  await db.prepare(`INSERT INTO orders(id, created_at, updated_at, stage, writer, answers, brief, takes, owner_token) VALUES ('o1', ?, ?, 'ready', 'sol', '{}', '{}', '[{},{}]', 'tok')`).bind(now, now).run();
  return db;
}
const mf = start({...staging, PAYMENT_MOCK_ENABLED: 'false'});
const {VNPAY_HASH_SECRET: _secret, ...noSecret} = staging;
const {VIDEO_ENABLED: _video, ...noVideo} = main;
const live = start(noVideo); // bien cua ban chinh, tat ban video
const tester = start({...main, PAYMENT_TEST_EMAILS: 'Thu@test.vn, khac@test.vn'});
const sim = start(noSecret); // dung nhu v1: co gia lap, khong co secret VNPAY
try {
  const db = await prepare(mf);
  const call = (path, init = {}) => mf.dispatchFetch(`https://v1.solsong.ai${path}`, {redirect: 'manual', ...init});

  check('readiness', await (await call('/api/payments/readiness')).json(), {status: 'READY', enabled: true, provider: 'vnpay', environment: 'staging', simulated: false, paused: false, videoOpen: true});

  const created = await call('/api/payments/vnpay/create', {
    method: 'POST', headers: {'Content-Type': 'application/json', 'X-Order-Token': 'tok', 'Idempotency-Key': 'payment-env-test-0001'},
    body: JSON.stringify({orderId: 'o1', chosen: 0, products: ['song']}),
  });
  const pay = await created.json();
  check('create', [created.status, pay.status], [200, 'PENDING']);
  check('sandbox gateway', new URL(pay.paymentUrl).origin, 'https://sandbox.vnpayment.vn');
  const attempt = () => db.prepare('SELECT environment, status FROM payment_attempts WHERE payment_id = ?').bind(pay.paymentId).first();
  check('ledger row', await attempt(), {environment: 'test', status: 'PENDING'});

  const sent = new URL(pay.paymentUrl).searchParams;
  const back = {
    vnp_TmnCode: staging.VNPAY_TMN_CODE, vnp_TxnRef: pay.txnRef, vnp_Amount: sent.get('vnp_Amount'), vnp_OrderInfo: sent.get('vnp_OrderInfo'),
    vnp_ResponseCode: '00', vnp_TransactionStatus: '00', vnp_TransactionNo: '123',
  };
  const query = new URLSearchParams(Object.entries(back).sort(([a], [b]) => (a < b ? -1 : 1))).toString();
  const sign = q => `${q}&vnp_SecureHash=${createHmac('sha512', SECRET).update(q).digest('hex')}`;
  check('ipn from unknown ip', (await call(`/api/payments/vnpay/ipn?${sign(query)}`, {headers: {'CF-Connecting-IP': '8.8.8.8'}})).status, 403);
  check('return, bad signature', (await call(`/api/payments/vnpay/return?${query}&vnp_SecureHash=${'0'.repeat(128)}`)).status, 400);
  check('still pending', (await attempt()).status, 'PENDING');
  check('return', (await call(`/api/payments/vnpay/return?${sign(query)}`)).status, 303);
  check('paid', (await attempt()).status, 'PAID');

  const fixture = await call('/api/test/fixture-order', {method: 'POST'});
  check('fixture route removed', fixture.status, 404);

  // ── 3. Thanh toan gia lap ──
  const sdb = await prepare(sim);
  const scall = (path, init = {}) => sim.dispatchFetch(`https://v1.solsong.ai${path}`, {redirect: 'manual', ...init});
  const buy = (products, key, token = 'tok') => scall('/api/payments/vnpay/create', {
    method: 'POST', headers: {'Content-Type': 'application/json', 'X-Order-Token': token, 'Idempotency-Key': key},
    body: JSON.stringify({orderId: 'o1', chosen: 1, products, bankCode: 'VNPAYQR'}),
  });
  check('sim readiness', await (await scall('/api/payments/readiness')).json(), {status: 'SIMULATED', enabled: true, provider: 'vnpay', environment: 'staging', simulated: true, paused: false, videoOpen: true});
  check('sim, not the owner', (await buy(['song'], 'payment-env-test-0002', 'other')).status, 403);
  check('sim, nothing granted', (await sdb.prepare('SELECT COUNT(*) AS n FROM entitlements').first()).n, 0);
  const s1 = await buy(['song', 'karaoke'], 'payment-env-test-0003');
  const s1b = await s1.json();
  check('sim create', [s1.status, s1b.status, s1b.paymentUrl], [200, 'PAID', `/?paymentId=${s1b.paymentId}&orderId=o1`]);
  const row = await sdb.prepare('SELECT unlocked_at, chosen, karaoke_paid, dl_paid FROM orders').first();
  check('sim unlocked', [!!row.unlocked_at, row.chosen, row.karaoke_paid, row.dl_paid], [true, 1, 1, 0]);
  const led = await sdb.prepare('SELECT status, environment, provider_transaction_no AS no FROM payment_attempts').first();
  check('sim ledger', [led.status, led.environment, led.no], ['PAID', 'test', `GIALAP${s1b.txnRef}`]);
  check('sim result page', (await (await scall(`/api/payments/result/${s1b.paymentId}`)).json()).status, 'PAID');
  check('sim add-on', (await buy(['download'], 'payment-env-test-0004')).status, 200);
  check('sim add-on granted', (await sdb.prepare('SELECT dl_paid FROM orders').first()).dl_paid, 1);
  check('sim video on sale', (await buy(['slideshow'], 'payment-env-test-0005')).status, 200);

  // ── 4. Ban chinh khi tat VIDEO_ENABLED: video "Sap ra mat", may chu tu choi, khong ghi giao dich ──
  const ldb = await prepare(live);
  const lcall = (path, init = {}) => live.dispatchFetch(`https://solsong.ai${path}`, {redirect: 'manual', ...init});
  let n = 0;
  const lbuy = products => lcall('/api/payments/vnpay/create', {
    method: 'POST', headers: {'Content-Type': 'application/json', 'X-Order-Token': 'tok', 'Idempotency-Key': `payment-env-live-${String(++n).padStart(4, '0')}`},
    body: JSON.stringify({orderId: 'o1', chosen: 0, products}),
  });
  check('live readiness', await (await lcall('/api/payments/readiness')).json(), {status: 'READY', enabled: true, provider: 'vnpay', environment: 'production', simulated: false, paused: false, videoOpen: false});
  for (const products of [['song', 'sing'], ['song', 'slideshow'], ['song', 'karaoke', 'slideshow', 'sing']]) check(`live refuses ${products}`, (await lbuy(products)).status, 409);
  check('live, nothing written', (await ldb.prepare('SELECT COUNT(*) AS n FROM payment_attempts').first()).n, 0);
  check('live still sells the rest', (await lbuy(['song', 'download', 'acoustic', 'karaoke'])).status, 200);
  await ldb.prepare("UPDATE orders SET unlocked_at = 1").run();
  check('live refuses a video add-on', (await lbuy(['song', 'sing'])).status, 409);

  // ── 5. Ban chinh thu tien that: chi IPN tu IP live cua VNPAY moi mo khoa ──
  await ldb.prepare('DELETE FROM payment_items').run();
  await ldb.prepare('DELETE FROM payment_attempts').run();
  await ldb.prepare('UPDATE orders SET unlocked_at = NULL').run();
  const lreq = key => lcall('/api/payments/vnpay/create', {
    method: 'POST', headers: {'Content-Type': 'application/json', 'X-Order-Token': 'tok', 'Idempotency-Key': key},
    body: JSON.stringify({orderId: 'o1', chosen: 0, products: ['song'], bankCode: 'VNPAYQR'}),
  });
  const lp = await (await lreq('payment-env-live-qr01')).json();
  const lu = new URL(lp.paymentUrl);
  check('live url', [lu.origin + lu.pathname, lu.searchParams.get('vnp_TmnCode'), lu.searchParams.get('vnp_Command'), lu.searchParams.get('vnp_ReturnUrl')], ['https://pay.vnpay.vn/vpcpay.html', 'SOLSONG1', 'pay', 'https://solsong.ai/api/payments/vnpay/return']);
  check('live qr goes to the gateway', [lp.qrMode, lp.qrContent, lu.searchParams.get('vnp_BankCode')], ['redirect_fallback', undefined, 'VNPAYQR']);
  const lrow = () => ldb.prepare('SELECT gateway, status, tmn_code FROM payment_attempts WHERE payment_id = ?').bind(lp.paymentId).first();
  check('live ledger', await lrow(), {gateway: 'live', status: 'PENDING', tmn_code: 'SOLSONG1'});
  const lq = o => sign(new URLSearchParams(Object.entries({
    vnp_TmnCode: 'SOLSONG1', vnp_TxnRef: lp.txnRef, vnp_Amount: lu.searchParams.get('vnp_Amount'), vnp_OrderInfo: lu.searchParams.get('vnp_OrderInfo'),
    vnp_ResponseCode: '00', vnp_TransactionStatus: '00', vnp_TransactionNo: '456', ...o,
  }).sort(([a], [b]) => (a < b ? -1 : 1))).toString());
  const ipn = async (q, ip) => { const x = await lcall(`/api/payments/vnpay/ipn?${q}`, {headers: {'CF-Connecting-IP': ip}}); return [x.status, (await x.json()).RspCode]; };
  check('live return does not unlock', [(await lcall(`/api/payments/vnpay/return?${lq()}`)).status, (await lrow()).status], [303, 'PENDING']);
  check('live ipn from a sandbox ip', await ipn(lq(), '58.187.148.92'), [403, '99']);
  check('live ipn, bad signature', await ipn(lq().replace(/.{128}$/, '0'.repeat(128)), '113.52.45.78'), [200, '97']);
  check('live ipn, sandbox terminal', await ipn(lq({vnp_TmnCode: 'SOLYCTT1'}), '113.52.45.78'), [200, '97']);
  check('live ipn, wrong amount', await ipn(lq({vnp_Amount: '100'}), '113.52.45.78'), [200, '04']);
  check('live still locked', (await ldb.prepare('SELECT unlocked_at FROM orders').first()).unlocked_at, null);
  check('live ipn', await ipn(lq(), '113.52.45.78'), [200, '00']);
  check('live ipn replay', await ipn(lq(), '113.52.45.78'), [200, '02']);
  check('live paid', [(await lrow()).status, !!(await ldb.prepare('SELECT unlocked_at FROM orders').first()).unlocked_at], ['PAID', true]);
  // Tien ve tre (don da EXPIRED) hoac thanh cong sau that bai: van mo khoa. Tra trung thi giu lai doi soat.
  const VNP_IP = '113.52.45.78';
  const fresh = async (id, products = ['song']) => {
    await ldb.prepare(`INSERT INTO orders(id, created_at, updated_at, stage, writer, answers, brief, takes, owner_token) VALUES (?, ?, ?, 'ready', 'sol', '{}', '{}', '[{},{}]', ?)`).bind(id, Date.now(), Date.now(), `tok-${id}`).run();
    return again(id, 'a', products);
  };
  const again = async (id, key, products = ['song']) => {
    const p = await (await lcall('/api/payments/vnpay/create', {
      method: 'POST', headers: {'Content-Type': 'application/json', 'X-Order-Token': `tok-${id}`, 'Idempotency-Key': `payment-env-late-${id}-${key}`},
      body: JSON.stringify({orderId: id, chosen: 1, products}),
    })).json();
    const u = new URL(p.paymentUrl).searchParams;
    const send = (o = {}) => ipn(lq({vnp_TxnRef: p.txnRef, vnp_Amount: u.get('vnp_Amount'), vnp_OrderInfo: u.get('vnp_OrderInfo'), ...o}), VNP_IP);
    return {
      send, fail: (no = '0') => send({vnp_ResponseCode: '24', vnp_TransactionStatus: '02', vnp_TransactionNo: no}),
      expire: async () => {
        await ldb.prepare('UPDATE payment_attempts SET expires_at = 1 WHERE payment_id = ?').bind(p.paymentId).run();
        return (await (await lcall(`/api/payments/result/${p.paymentId}`)).json()).status;
      },
      row: () => ldb.prepare('SELECT status, provider_transaction_no AS no, response_code AS rc, paid_at IS NOT NULL AS paid FROM payment_attempts WHERE payment_id = ?').bind(p.paymentId).first(),
      events: async () => (await ldb.prepare('SELECT response_code AS rc FROM payment_events WHERE payment_id = ? ORDER BY rc').bind(p.paymentId).all()).results.map(x => x.rc),
      open: async () => !!(await ldb.prepare('SELECT unlocked_at AS u FROM orders WHERE id = ?').bind(id).first()).u,
      grants: async () => (await ldb.prepare('SELECT product_id AS p FROM entitlements_all WHERE order_id = ? ORDER BY p').bind(id).all()).results.map(x => x.p),
    };
  };
  const PAID = no => ({status: 'PAID', no, rc: '00', paid: 1});
  const late = await fresh('late', ['song', 'download']);
  check('late: closed after polling', [await late.expire(), await late.open()], ['EXPIRED', false]);
  check('late: wrong amount refused', [await late.send({vnp_Amount: '100'}), (await late.row()).status], [[200, '04'], 'EXPIRED']);
  check('late: money unlocks', [await late.send({vnp_TransactionNo: '900'}), await late.row(), await late.open(), await late.grants()], [[200, '00'], PAID('900'), true, ['download', 'song']]);
  check('late: replay', [await late.send({vnp_TransactionNo: '900'}), await late.grants()], [[200, '02'], ['download', 'song']]);
  // Ma giao dich luc that bai: khong co ('0'), khac, hoac trung voi luc thanh cong
  for (const [id, before, after] of [['fail0', '0', '901'], ['failx', '902', '903'], ['fails', '904', '904']]) {
    const f = await fresh(id);
    check(`${id}: failure closes`, [await f.fail(before), (await f.row()).status, await f.open()], [[200, '00'], 'FAILED', false]);
    check(`${id}: failure replay`, [await f.fail(before), (await f.row()).status], [[200, '02'], 'FAILED']);
    check(`${id}: then success`, [await f.send({vnp_TransactionNo: after}), await f.row(), await f.open(), await f.events()], [[200, '00'], PAID(after), true, ['00', '24']]);
    check(`${id}: late failure cannot undo`, [await f.fail(before), await f.row(), await f.open()], [[200, '02'], PAID(after), true]);
  }
  const both = await fresh('both');
  await both.expire();
  check('expired, failed, then success', [await both.fail('905'), await both.send({vnp_TransactionNo: '906'}), await both.row(), await both.open()], [[200, '00'], [200, '00'], PAID('906'), true]);
  // Het han, khach mua lai va tra xong, roi tien cua luot cu moi ve: khong cap 2 lan, cho nhan vien hoan
  for (const [id, close] of [['twice', a => a.expire()], ['twicef', a => a.fail()]]) {
    const first = await fresh(id);
    await close(first);
    const second = await again(id, 'b');
    check(`${id}: second attempt`, await second.send({vnp_TransactionNo: '910'}), [200, '00']);
    check(`${id}: first one goes to review`, [await first.send({vnp_TransactionNo: '911'}), await first.row(), await second.row(), await first.grants()],
      [[200, '04'], {status: 'REVIEW_REQUIRED', no: '911', rc: '00', paid: 1}, PAID('910'), ['song']]);
  }

  // Lan thu cu tu thoi sandbox khong duoc dung lai
  await ldb.prepare('UPDATE orders SET unlocked_at = NULL').run();
  await ldb.prepare('DELETE FROM entitlements').run();
  await ldb.prepare(`INSERT INTO payment_attempts(payment_id, order_id, provider, environment, tmn_code, txn_ref, idempotency_key, amount_vnd, chosen, status, created_at, expires_at) VALUES ('old', 'o1', 'vnpay', 'test', 'SOLYCTT1', 'SSOLD', 'payment-env-live-old1', 149000, 0, 'PENDING', 1, ?)`).bind(Date.now() + 9e5).run();
  check('old rows default to sandbox', (await ldb.prepare("SELECT gateway FROM payment_attempts WHERE payment_id = 'old'").first()).gateway, 'sandbox');
  check('sandbox attempt is not reused', (await lreq('payment-env-live-old1')).status, 409);

  // ── 6. Gia thu 5.000d: chi email trong PAYMENT_TEST_EMAILS, theo phien dang nhap ──
  const tdb = await prepare(tester);
  for (const [email, sid] of [['thu@test.vn', 'sid-thu'], ['khach@test.vn', 'sid-khach']]) {
    await tdb.prepare('INSERT INTO users(email, name, created_at) VALUES (?, ?, 1)').bind(email, 'Ten').run();
    await tdb.prepare('INSERT INTO sessions(token_hash, email, created_at, expires_at) VALUES (?, ?, 1, ?)').bind(createHash('sha256').update(sid).digest('hex'), email, Date.now() + 9e6).run();
  }
  let k = 0;
  const price = async (sid, products = ['song']) => {
    const x = await (await tester.dispatchFetch('https://solsong.ai/api/payments/vnpay/create', {
      method: 'POST', headers: {'Content-Type': 'application/json', 'X-Order-Token': 'tok', 'Idempotency-Key': `payment-env-price-${String(++k).padStart(3, '0')}`, ...(sid ? {Cookie: `ss_sid=${sid}`} : {})},
      body: JSON.stringify({orderId: 'o1', chosen: 0, products, email: 'thu@test.vn'}),
    })).json();
    return [x.amountVnd, new URL(x.paymentUrl).searchParams.get('vnp_Amount')];
  };
  check('test price', await price('sid-thu'), [5000, '500000']);
  check('test price, two products', await price('sid-thu', ['song', 'karaoke']), [10000, '1000000']);
  check('other customer pays full', await price('sid-khach', ['song', 'karaoke']), [198000, '19800000']);
  check('not signed in pays full', await price(null, ['song', 'karaoke']), [198000, '19800000']);
  // Bien that cua ban chinh: video dang ban, dung gia
  check('main readiness', await (await tester.dispatchFetch('https://solsong.ai/api/payments/readiness')).json(), {status: 'READY', enabled: true, provider: 'vnpay', environment: 'production', simulated: false, paused: false, videoOpen: true});
  await tdb.prepare('UPDATE orders SET unlocked_at = 1').run();
  check('main sells the photo video', await price('sid-khach', ['slideshow']), [99000, '9900000']);
  check('main sells the singing video', await price('sid-khach', ['sing']), [499000, '49900000']);

  // ── 7. Tam dung thanh toan: khong tao giao dich moi, nhung tien cua giao dich da tao truoc van mo khoa ──
  check('payment is open on both sites', [mainPaused, staging.PAYMENT_PAUSED], [undefined, undefined]);
  check('pause does not touch the simulated v1', [paymentConfig({...staging, PAYMENT_PAUSED: 'true'}).simulated, paymentConfig({...staging, PAYMENT_PAUSED: 'true'}).paused], [true, false]);
  const before = await fresh('hold');
  const count = async () => (await (await live.getD1Database('DB')).prepare('SELECT COUNT(*) AS n FROM payment_attempts').first()).n;
  const had = await count();
  await live.setOptions(options({...main, PAYMENT_PAUSED: 'true'}));
  const nowDb = await live.getD1Database('DB');
  check('paused readiness', await (await lcall('/api/payments/readiness')).json(), {status: 'PAUSED', enabled: false, provider: 'vnpay', environment: 'production', simulated: false, paused: true, videoOpen: true});
  const no = await lreq('payment-env-paused-01');
  check('paused refuses a new payment', [no.status, (await no.json()).error.startsWith('Đang cập nhật tính năng thanh toán'), await count()], [503, true, had]);
  check('paused still settles an earlier payment', await before.send({vnp_TransactionNo: '920'}), [200, '00']);
  check('paused: the song is unlocked', !!(await nowDb.prepare("SELECT unlocked_at AS u FROM orders WHERE id = 'hold'").first()).u, true);
  check('no outside requests', outside, []);
} finally {
  await Promise.all([mf.dispose(), sim.dispose(), live.dispose(), tester.dispose()]);
}
console.log(`${passed} checks passed`);
