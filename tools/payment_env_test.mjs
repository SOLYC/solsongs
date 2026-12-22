// Kiem tra VNPAY theo APP_ENV / VNPAY_ENV, dung cau hinh that trong wrangler.jsonc voi secret gia.
// Miniflare, D1 rong tu migrations/, moi request ra ngoai bi chan.
//   node tools/payment_env_test.mjs
import assert from 'node:assert/strict';
import {execSync} from 'node:child_process';
import {createHmac} from 'node:crypto';
import {readdirSync, readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {convertV4MiniflareOptions, Miniflare, Response as MfResponse} from 'miniflare';
import {unstable_readConfig} from 'wrangler';

const SECRET = 'fake-vnpay-secret';
let passed = 0;
const check = (name, actual, expected) => { assert.deepEqual(actual, expected, name); passed++; };

// ── 1. paymentConfig: moi to hop ──
const bundled = await build({entryPoints: ['src/worker/payment.ts'], bundle: true, format: 'esm', write: false});
const {paymentConfig} = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const staging = {...unstable_readConfig({config: 'wrangler.jsonc', env: 'staging'}).vars, VNPAY_HASH_SECRET: SECRET};
const main = {...unstable_readConfig({config: 'wrangler.jsonc'}).vars, VNPAY_HASH_SECRET: SECRET};
check('wrangler staging vars', [staging.APP_ENV, staging.VNPAY_ENV], ['staging', 'test']);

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
check('main vars', [paymentConfig(main).status, paymentConfig(main).environment], ['READY', 'test']);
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
const mf = new Miniflare(convertV4MiniflareOptions({
  modules: true, script: readFileSync(`${OUT}/index.js`, 'utf8'), compatibilityDate: '2026-11-01',
  d1Databases: {DB: 'payment-env-test'}, kvNamespaces: ['BLOBS'], bindings: {...staging, POC_PASSCODE: 'fake-pass'},
  outboundService(req) { outside.push(req.url); return new MfResponse('blocked', {status: 599}); },
}));
try {
  const db = await mf.getD1Database('DB');
  for (const f of readdirSync('migrations').sort()) {
    const sql = `${readFileSync(`migrations/${f}`, 'utf8').replace(/--.*$/gm, '')};`;
    for (const s of sql.match(/\s*CREATE TRIGGER[\s\S]*?END;|[^;]+;/g) ?? []) if (!/^[;\s]*$/.test(s)) await db.prepare(s.trim()).run();
  }
  const now = Date.now();
  await db.prepare(`INSERT INTO orders(id, created_at, updated_at, stage, writer, answers, brief, takes, owner_token) VALUES ('o1', ?, ?, 'ready', 'sol', '{}', '{}', '[{},{}]', 'tok')`).bind(now, now).run();
  const call = (path, init = {}) => mf.dispatchFetch(`https://v1.solsong.ai${path}`, {redirect: 'manual', ...init});

  check('readiness', await (await call('/api/payments/readiness')).json(), {status: 'READY', enabled: true, provider: 'vnpay', environment: 'staging'});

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

  const fixture = await call('/api/test/fixture-order', {method: 'POST', headers: {'X-Passcode': 'fake-pass'}});
  check('fixture route closed on staging', fixture.status, 404);
  check('no outside requests', outside, []);
} finally {
  await mf.dispose();
}
console.log(`${passed} checks passed`);
