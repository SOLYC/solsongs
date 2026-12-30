import {PRICES} from '../shared/catalog';

export type ProductId = 'song' | 'download' | 'acoustic' | 'karaoke' | 'slideshow' | 'sing';
export type PaymentProduct = {id: ProductId; title: string; unitAmount: number; quantity: 1};
export type PaymentSelection = {chosen: number; products: ProductId[]};
export type VnpayConfig = {
  tmnCode: string;
  hashSecret: string;
  paymentUrl: string;
  returnUrl: string;
  ipnUrl: string;
};
export type PaymentEnvironment = 'local' | 'test';
/** Cong dang noi: 'live' la tien that. Ghi vao payment_attempts.gateway. */
export type PaymentGateway = 'sandbox' | 'live';

const PRODUCT_TITLE: Record<ProductId, string> = {
  song: 'Mở khoá bài hát', download: 'Gói tải xuống', acoustic: 'Bản acoustic', karaoke: 'Karaoke', slideshow: 'Video ảnh kỷ niệm', sing: 'Video bạn hát',
};
const PRICE: Record<ProductId, number> = {
  song: PRICES.song, download: PRICES.download, acoustic: PRICES.acoustic, karaoke: PRICES.karaoke, slideshow: PRICES.slideshow, sing: PRICES.sing,
};
const HASH_FIELDS = new Set(['vnp_SecureHash', 'vnp_SecureHashType']);
const HEX = /^[0-9a-f]{128}$/i;
const encoder = new TextEncoder();
const TEST_PAYMENT_URL = 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html';
const LIVE_PAYMENT_URL = 'https://pay.vnpay.vn/vpcpay.html';
const TEST_QUERY_URL = 'https://sandbox.vnpayment.vn/merchant_webapi/api/transaction';
const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export function paymentConfig(env: Record<string, unknown>) {
  const appEnv = String(env.APP_ENV ?? 'local');
  const provider = String(env.PAYMENT_PROVIDER ?? 'vnpay');
  const enabled = String(env.PAYMENT_ENABLED ?? 'false') === 'true';
  const mockEnabled = String(env.PAYMENT_MOCK_ENABLED ?? 'false') === 'true';
  const vnpayEnv = String(env.VNPAY_ENV ?? 'test');
  const tmnCode = String(env.VNPAY_TMN_CODE ?? '');
  const hashSecret = String(env.VNPAY_HASH_SECRET ?? '');
  const paymentUrl = String(env.VNPAY_PAYMENT_URL ?? TEST_PAYMENT_URL);
  const returnUrl = String(env.VNPAY_RETURN_URL ?? '');
  const ipnUrl = String(env.VNPAY_IPN_URL ?? '');
  const baseUrl = String(env.APP_BASE_URL ?? '');
  // Ban thu v1 (APP_ENV=staging) dung cong sandbox, ghi so nhu 'test' (CHECK cua payment_attempts chi nhan local/test).
  // Chi khi VNPAY_ENV=test; moi to hop khac van CONFIG_REQUIRED.
  // Tien that: phai du ca APP_ENV=production, VNPAY_ENV=production va dung URL cong live. Lech mot thu la CONFIG_REQUIRED.
  const live = appEnv === 'production' && vnpayEnv === 'production';
  // Cot environment chi nhan local/test (dung lai bang rat rui ro); tien that hay thu phan biet bang cot gateway.
  const environment = live || (appEnv === 'staging' && vnpayEnv === 'test') ? 'test' : appEnv;
  const envConsistent = live || ((environment === 'local' || environment === 'test') && vnpayEnv === 'test');
  let safePaymentHost = false;
  try {
    const u = new URL(paymentUrl);
    safePaymentHost = live ? u.href === LIVE_PAYMENT_URL : u.origin === new URL(TEST_PAYMENT_URL).origin;
  } catch { /* configuration is incomplete */ }
  // API tra soat/hoan tien cua cong live: chi dung khi da dat VNPAY_QUERY_URL (VNPAY xac nhan), khong doan.
  let liveQueryUrl = '';
  try {
    const u = new URL(String(env.VNPAY_QUERY_URL ?? ''));
    if (u.protocol === 'https:' && u.hostname.endsWith('.vnpay.vn')) liveQueryUrl = u.href;
  } catch { /* chua cau hinh */ }
  const safeAppUrl = (value: string) => {
    try {
      const base = new URL(baseUrl);
      const u = new URL(value);
      return base.protocol === 'https:' && u.protocol === 'https:' && u.origin === base.origin;
    } catch { return false; }
  };
  const ready = enabled && provider === 'vnpay' && envConsistent && safePaymentHost &&
    !!tmnCode && !!hashSecret && safeAppUrl(returnUrl) && safeAppUrl(ipnUrl);
  // Thanh toan gia lap: bam la mo khoa, khong qua cong. Chi ban thu v1 (APP_ENV=staging); solsong.ai (APP_ENV=test) bat co cung khong chay.
  const simulated = enabled && mockEnabled && provider === 'vnpay' && appEnv === 'staging' && vnpayEnv === 'test';
  // Tam dung ban: chi chan tao giao dich moi. IPN, trang ket qua va tra soat van chay de khach dang tra do khong mat tien.
  const paused = !simulated && String(env.PAYMENT_PAUSED ?? 'false') === 'true';
  return {
    environment: environment as PaymentEnvironment,
    gateway: (live ? 'live' : 'sandbox') as PaymentGateway,
    provider,
    enabled: ready,
    status: !enabled ? 'DISABLED' : ready ? 'READY' : 'CONFIG_REQUIRED',
    config: ready ? {tmnCode, hashSecret, paymentUrl, returnUrl, ipnUrl} satisfies VnpayConfig : null,
    queryUrl: live ? liveQueryUrl : vnpayEnv === 'test' ? TEST_QUERY_URL : '',
    simulated,
    paused,
    tmnCode,
  };
}

/** Hai san pham video. Chi mo ban khi VIDEO_ENABLED = "true"; thieu bien thi khach thay "Sap ra mat" va may chu khong nhan don. */
const VIDEO_PRODUCTS: ReadonlySet<string> = new Set<ProductId>(['slideshow', 'sing']);
export const videoEnabled = (env: {VIDEO_ENABLED?: unknown}) => env.VIDEO_ENABLED === 'true';
export const videoBlocked = (env: {VIDEO_ENABLED?: unknown}, items: {id: string}[]) => !videoEnabled(env) && items.some(i => VIDEO_PRODUCTS.has(i.id));

export function canonicalVnpayData(params: URLSearchParams | Record<string, string>): string {
  const pairs: [string, string][] = params instanceof URLSearchParams ? [...params.entries()] : Object.entries(params);
  return pairs.filter(([key]) => !HASH_FIELDS.has(key))
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, value]) => `${encode(key)}=${encode(value)}`).join('&');
}

async function hmacSha512(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), {name: 'HMAC', hash: 'SHA-512'}, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value)));
  return [...signature].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function signVnpay(params: URLSearchParams | Record<string, string>, secret: string): Promise<string> {
  if (!secret) throw new Error('VNPAY hash secret is not configured.');
  return hmacSha512(secret, canonicalVnpayData(params));
}

export async function verifyVnpay(params: URLSearchParams, secret: string): Promise<boolean> {
  const supplied = params.get('vnp_SecureHash') ?? '';
  if (!HEX.test(supplied) || !secret || params.getAll('vnp_SecureHash').length !== 1) return false;
  // Duplicate protocol fields are rejected, not ambiguously interpreted via URLSearchParams.get().
  for (const key of params.keys()) if (params.getAll(key).length !== 1) return false;
  const expected = await signVnpay(params, secret);
  let diff = supplied.length ^ expected.length;
  for (let i = 0; i < Math.max(supplied.length, expected.length); i++) diff |= (supplied.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
  return diff === 0;
}

export function normalizeSelection(input: unknown, takeCount: number, alreadyOwned: ProductId[] = []): PaymentProduct[] {
  if (!input || typeof input !== 'object') throw new Error('Gói thanh toán không hợp lệ.');
  const selection = input as Partial<PaymentSelection>;
  if (!Number.isInteger(selection.chosen) || selection.chosen! < 0 || selection.chosen! >= takeCount) throw new Error('Bản nhạc đã chọn không hợp lệ.');
  if (!Array.isArray(selection.products)) throw new Error('Danh sách sản phẩm không hợp lệ.');
  const products = [...new Set(selection.products)];
  if (!products.includes('song') && !alreadyOwned.includes('song')) throw new Error('Gói thanh toán cần bao gồm bài hát.');
  if (products.some(id => typeof id !== 'string' || !(id in PRICE))) throw new Error('Sản phẩm không có trong catalog.');
  const due = products.filter(id => !alreadyOwned.includes(id));
  if (!due.length) throw new Error('Các sản phẩm đã được sở hữu.');
  if (alreadyOwned.includes('song') && due.includes('song')) throw new Error('Bài hát đã được mở khoá.');
  return due.map(id => ({id, title: PRODUCT_TITLE[id], unitAmount: PRICE[id], quantity: 1}));
}

/** Gia thu cong live: 5.000d moi san pham, chi cho email trong secret PAYMENT_TEST_EMAILS (cach nhau dau phay). */
export const TEST_UNIT_AMOUNT = 5000;
export function withTestPrice(env: {PAYMENT_TEST_EMAILS?: string}, email: string | null | undefined, items: PaymentProduct[]): PaymentProduct[] {
  const list = (env.PAYMENT_TEST_EMAILS ?? '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
  return email && list.includes(email.toLowerCase()) ? items.map(i => ({...i, unitAmount: TEST_UNIT_AMOUNT})) : items;
}

export function amountOf(items: PaymentProduct[]): number {
  const amount = items.reduce((sum, item) => sum + item.unitAmount * item.quantity, 0);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Số tiền thanh toán không hợp lệ.');
  return amount;
}

export function paymentOrderInfo(paymentId: string): string {
  if (!/^[0-9a-f]{32}$/i.test(paymentId)) throw new Error('Payment identifier is invalid.');
  return `SolSongsPayment${paymentId}`;
}

export function paymentIdFromOrderInfo(orderInfo: string): string | null {
  const match = /^SolSongsPayment([0-9a-f]{32})$/i.exec(orderInfo);
  return match?.[1] ?? null;
}

export async function createVnpayUrl(config: VnpayConfig, args: {
  paymentRef: string; amountVnd: number; orderInfo: string; ipAddress: string; bankCode?: 'VNPAYQR'; command?: 'pay' | 'genqr'; now?: Date; expiresInMinutes?: number;
}): Promise<string> {
  if (!config.tmnCode || !config.hashSecret || !config.paymentUrl || !config.returnUrl || !config.ipnUrl) throw new Error('VNPAY configuration is incomplete.');
  if (config.paymentUrl !== LIVE_PAYMENT_URL && new URL(config.paymentUrl).origin !== new URL(TEST_PAYMENT_URL).origin) throw new Error('VNPAY endpoint is invalid.');
  if (!Number.isSafeInteger(args.amountVnd) || args.amountVnd <= 0 || args.amountVnd > Number.MAX_SAFE_INTEGER / 100) throw new Error('Số tiền thanh toán không hợp lệ.');
  const now = args.now ?? new Date();
  const expiry = new Date(now.getTime() + (args.expiresInMinutes ?? 15) * 60_000);
  const fmt = (date: Date) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(date).filter(p => p.type !== 'literal').map(p => [p.type, p.value]));
    return `${parts.year}${parts.month}${parts.day}${parts.hour}${parts.minute}${parts.second}`;
  };
  const command = args.command ?? 'pay';
  const params: Record<string, string> = {
    vnp_Version: '2.1.0', vnp_Command: command, vnp_TmnCode: config.tmnCode,
    vnp_Amount: String(args.amountVnd * 100), vnp_CurrCode: 'VND', vnp_TxnRef: args.paymentRef,
    vnp_OrderInfo: args.orderInfo, vnp_OrderType: 'other', vnp_Locale: 'vn',
    vnp_ReturnUrl: config.returnUrl, vnp_IpAddr: args.ipAddress, vnp_CreateDate: fmt(now), vnp_ExpireDate: fmt(expiry),
  };
  if (command === 'pay' && args.bankCode === 'VNPAYQR') params.vnp_BankCode = 'VNPAYQR';
  const secureHash = await signVnpay(params, config.hashSecret);
  const query = Object.entries(params).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, value]) => `${encode(key)}=${encode(value)}`).join('&');
  return `${config.paymentUrl}?${query}&vnp_SecureHash=${secureHash}`;
}

export type VnpayQrResult =
  | {ok: true; qrContent: string; code: string; message: string}
  | {ok: false; code: string; message: string};

export async function generateVnpayQr(config: VnpayConfig, args: {
  paymentRef: string; amountVnd: number; orderInfo: string; ipAddress: string; now?: Date; expiresInMinutes?: number;
}): Promise<VnpayQrResult> {
  try {
    const url = await createVnpayUrl(config, {...args, command: 'genqr'});
    const res = await fetch(url, {redirect: 'manual', signal: AbortSignal.timeout(4000)});
    const ct = res.headers.get('content-type') ?? '';
    if (!res.ok || !ct.includes('application/json')) {
      return {ok: false, code: String(res.status), message: `VNPAY returned HTTP ${res.status} (${ct || 'no content-type'}) instead of JSON QR payload.`};
    }
    const data = await res.json() as {code?: string; message?: string; qrcontent?: string};
    if (data?.code === '00' && typeof data.qrcontent === 'string' && data.qrcontent.length > 0) {
      return {ok: true, qrContent: data.qrcontent, code: data.code, message: data.message ?? 'Success'};
    }
    return {ok: false, code: String(data?.code ?? 'ERR'), message: String(data?.message ?? 'QR generation failed')};
  } catch (e) {
    return {ok: false, code: 'NETWORK_ERROR', message: e instanceof Error ? e.message : 'Network error'};
  }
}

export function providerPaid(params: URLSearchParams): boolean {
  return params.get('vnp_ResponseCode') === '00' && params.get('vnp_TransactionStatus') === '00';
}

export function paymentRef(): string {
  return `SS${Date.now().toString(36).toUpperCase()}${Array.from(crypto.getRandomValues(new Uint8Array(8)), n => n.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

export function formatVnpayDate(date: Date): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).filter(p => p.type !== 'literal').map(p => [p.type, p.value]));
  return `${parts.year}${parts.month}${parts.day}${parts.hour}${parts.minute}${parts.second}`;
}

async function verifyPipeSignature(fields: unknown[], suppliedHash: unknown, secret: string): Promise<boolean> {
  const supplied = typeof suppliedHash === 'string' ? suppliedHash : '';
  if (!HEX.test(supplied) || !secret) return false;
  const data = fields.map(v => (v === undefined || v === null ? '' : String(v))).join('|');
  const expected = await hmacSha512(secret, data);
  let diff = supplied.length ^ expected.length;
  for (let i = 0; i < Math.max(supplied.length, expected.length); i++) diff |= (supplied.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
  return diff === 0;
}

export async function queryVnpayTransaction(config: VnpayConfig, queryUrl: string, args: {
  txnRef: string; transactionDate: string; ipAddress: string; orderInfo: string; transactionNo?: string; now?: Date;
}) {
  if (!queryUrl) throw new Error('VNPAY query URL is not configured.');
  const reqId = crypto.randomUUID().replace(/-/g, '');
  const createDate = formatVnpayDate(args.now ?? new Date());
  const version = '2.1.0';
  const command = 'querydr';
  const data = [reqId, version, command, config.tmnCode, args.txnRef, args.transactionDate, createDate, args.ipAddress, args.orderInfo].join('|');
  const secureHash = await hmacSha512(config.hashSecret, data);
  const payload: Record<string, string> = {
    vnp_RequestId: reqId, vnp_Version: version, vnp_Command: command, vnp_TmnCode: config.tmnCode,
    vnp_TxnRef: args.txnRef, vnp_OrderInfo: args.orderInfo, vnp_TransactionDate: args.transactionDate,
    vnp_CreateDate: createDate, vnp_IpAddr: args.ipAddress, vnp_SecureHash: secureHash,
  };
  if (args.transactionNo) payload.vnp_TransactionNo = args.transactionNo;
  let res: Response;
  try {
    res = await fetch(queryUrl, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload), signal: AbortSignal.timeout(8000),
    });
  } catch (e) {
    return {httpStatus: 504, requestId: reqId, signatureValid: false, body: {vnp_ResponseCode: '99', vnp_Message: e instanceof Error ? e.message : 'Provider unreachable'}};
  }
  const body = await res.json().catch(() => ({})) as Record<string, string | number | undefined>;
  const signatureValid = await verifyPipeSignature([
    body.vnp_ResponseId, body.vnp_Command, body.vnp_ResponseCode, body.vnp_Message, body.vnp_TmnCode,
    body.vnp_TxnRef, body.vnp_Amount, body.vnp_BankCode, body.vnp_PayDate, body.vnp_TransactionNo,
    body.vnp_TransactionType, body.vnp_TransactionStatus, body.vnp_OrderInfo, body.vnp_PromotionCode, body.vnp_PromotionAmount,
  ], body.vnp_SecureHash, config.hashSecret);
  return {httpStatus: res.status, requestId: reqId, signatureValid, body};
}

export async function refundVnpayTransaction(config: VnpayConfig, queryUrl: string, args: {
  txnRef: string; amountVnd: number; transactionType: '02' | '03'; transactionDate: string; createBy: string; ipAddress: string; orderInfo: string; transactionNo?: string; now?: Date;
}) {
  if (!queryUrl) throw new Error('VNPAY refund URL is not configured.');
  if (!Number.isSafeInteger(args.amountVnd) || args.amountVnd <= 0) throw new Error('Số tiền hoàn không hợp lệ.');
  const reqId = crypto.randomUUID().replace(/-/g, '');
  const createDate = formatVnpayDate(args.now ?? new Date());
  const version = '2.1.0';
  const command = 'refund';
  const amount = String(args.amountVnd * 100);
  const txnNo = args.transactionNo || '0';
  const data = [reqId, version, command, config.tmnCode, args.transactionType, args.txnRef, amount, txnNo, args.transactionDate, args.createBy, createDate, args.ipAddress, args.orderInfo].join('|');
  const secureHash = await hmacSha512(config.hashSecret, data);
  const payload: Record<string, string> = {
    vnp_RequestId: reqId, vnp_Version: version, vnp_Command: command, vnp_TmnCode: config.tmnCode,
    vnp_TransactionType: args.transactionType, vnp_TxnRef: args.txnRef, vnp_Amount: amount,
    vnp_TransactionNo: txnNo, vnp_TransactionDate: args.transactionDate, vnp_CreateBy: args.createBy,
    vnp_CreateDate: createDate, vnp_IpAddr: args.ipAddress, vnp_OrderInfo: args.orderInfo, vnp_SecureHash: secureHash,
  };
  let res: Response;
  try {
    res = await fetch(queryUrl, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload), signal: AbortSignal.timeout(8000),
    });
  } catch (e) {
    return {httpStatus: 504, requestId: reqId, signatureValid: false, body: {vnp_ResponseCode: '99', vnp_Message: e instanceof Error ? e.message : 'Provider unreachable'}};
  }
  const body = await res.json().catch(() => ({})) as Record<string, string | number | undefined>;
  const signatureValid = await verifyPipeSignature([
    body.vnp_ResponseId, body.vnp_Command, body.vnp_ResponseCode, body.vnp_Message, body.vnp_TmnCode,
    body.vnp_TxnRef, body.vnp_Amount, body.vnp_BankCode, body.vnp_PayDate, body.vnp_TransactionNo,
    body.vnp_TransactionType, body.vnp_TransactionStatus, body.vnp_OrderInfo,
  ], body.vnp_SecureHash, config.hashSecret);
  return {httpStatus: res.status, requestId: reqId, signatureValid, body};
}

export const productPrice = (id: ProductId) => PRICE[id];
