import {randomBytes} from 'node:crypto';

const base = process.env.ACCEPTANCE_BASE ?? 'http://localhost:8787';
const id = process.argv[2];
const token = process.argv[3];
if (!id || !token) throw new Error('Provide the synthetic fixture order id and owner token.');
const pass = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  if (!ok) process.exitCode = 1;
};
async function request(path, options = {}) {
  return fetch(`${base}${path}`, {redirect: 'manual', ...options});
}
const order = await request(`/api/orders/${id}`, {headers: {'X-Order-Token': token}});
const orderBody = await order.json();
pass('owner can retrieve ready fixture', order.status === 200 && orderBody.status === 'ready', `HTTP ${order.status}`);
pass('wrong owner token is denied', (await request(`/api/orders/${id}`, {headers: {'X-Order-Token': 'wrong'}})).status === 403);
pass('owner-token recovery remains disabled', (await request(`/api/orders/${id}/owner-token`, {method: 'POST'})).status === 410);
const previewUrl = orderBody.takes?.[0]?.previewUrl;
const preview = previewUrl ? await request(previewUrl) : null;
pass('preview audio is denied before payment', preview?.status === 403, `HTTP ${preview?.status ?? 'missing'}`);
pass('unsigned full audio is denied before purchase', (await request(`/api/media/audio/${id}/0`)).status === 403);
pass('download is denied before entitlement', (await request(`/api/media/download/${id}/0`)).status === 403);
const bundles = [
  {name: 'song only (149,000)', products: ['song'], expected: 149000, bankCode: undefined},
  {name: 'song + download (248,000)', products: ['song', 'download'], expected: 248000, bankCode: 'VNPAYQR'},
  {name: 'song + acoustic (198,000)', products: ['song', 'acoustic'], expected: 198000, bankCode: 'VNPAYQR'},
  {name: 'all products (297,000)', products: ['song', 'download', 'acoustic'], expected: 297000, bankCode: 'VNPAYQR'},
];
let firstPaymentId = '';
let firstIdem = '';
for (const b of bundles) {
  const idem = randomBytes(16).toString('hex');
  if (!firstIdem) firstIdem = idem;
  const payment = await request('/api/payments/vnpay/create', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Order-Token': token, 'Idempotency-Key': idem},
    body: JSON.stringify({orderId: id, chosen: 0, products: b.products, ...(b.bankCode ? {bankCode: b.bankCode} : {})}),
  });
  const paymentBody = await payment.json();
  let paymentHost = '';
  let vnpAmount = '';
  let vnpBankCode = '';
  let hasExpiry = false;
  try {
    const u = new URL(paymentBody.paymentUrl);
    paymentHost = u.host;
    vnpAmount = u.searchParams.get('vnp_Amount') ?? '';
    vnpBankCode = u.searchParams.get('vnp_BankCode') ?? '';
    hasExpiry = !!u.searchParams.get('vnp_CreateDate') && !!u.searchParams.get('vnp_ExpireDate');
  } catch { /* reported below */ }
  const bankOk = b.bankCode ? vnpBankCode === b.bankCode : !vnpBankCode;
  const qrOk = b.bankCode === 'VNPAYQR'
    ? (paymentBody.qrMode === 'merchant_hosted' ? (typeof paymentBody.qrContent === 'string' && paymentBody.qrContent.length > 50) : paymentBody.qrMode === 'redirect_fallback')
    : true;
  pass(`TEST bundle ${b.name} creates valid VNPAY Sandbox URL${b.bankCode === 'VNPAYQR' ? ' + Merchant-Hosted QR' : ''}`, payment.status === 200 && paymentHost === 'sandbox.vnpayment.vn' && paymentBody.amountVnd === b.expected && vnpAmount === String(b.expected * 100) && bankOk && hasExpiry && qrOk, `HTTP ${payment.status}; host=${paymentHost || 'none'}; amount=${paymentBody.amountVnd ?? 'none'}; bankCode=${vnpBankCode || 'card'}; qrMode=${paymentBody.qrMode ?? 'n/a'}; qrLen=${paymentBody.qrContent?.length ?? 0}`);
  if (!firstPaymentId && paymentBody.paymentId) firstPaymentId = paymentBody.paymentId;
}
if (firstIdem) {
  const conflict = await request('/api/payments/vnpay/create', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Order-Token': token, 'Idempotency-Key': firstIdem},
    body: JSON.stringify({orderId: id, chosen: 0, products: ['song', 'download']}),
  });
  pass('idempotency key rejects different bundle selection', conflict.status === 409, `HTTP ${conflict.status}`);
}
pass('unauthorized UAT fixture creation is denied', (await request('/api/test/fixture-order', {method: 'POST', headers: {'X-Passcode': 'wrong-passcode'}})).status === 403);
if (firstPaymentId) {
  pass('payment status is owner-protected', (await request(`/api/payments/status/${firstPaymentId}`, {headers: {'X-Order-Token': token}})).status === 200);
  pass('payment status denies another owner', (await request(`/api/payments/status/${firstPaymentId}`, {headers: {'X-Order-Token': 'wrong'}})).status === 403);
}
const badIpn = await request('/api/payments/vnpay/ipn?vnp_TxnRef=invalid&vnp_SecureHash=00');
const badIpnBody = await badIpn.json();
pass('invalid provider signature is rejected', badIpn.status === 200 && badIpnBody.RspCode === '97', `RspCode=${badIpnBody.RspCode}`);
pass('legacy unlock cannot grant entitlement', (await request(`/api/orders/${id}/unlock`, {method: 'POST'})).status === 503);
const finalOrder = await request(`/api/orders/${id}`, {headers: {'X-Order-Token': token}});
pass('order remains unpaid after creating attempt', finalOrder.status === 200 && !(await finalOrder.json()).unlocked);
console.log(`TEST-only synthetic order ${id}; one unpaid Sandbox payment attempt; no paid entitlement was granted.`);
