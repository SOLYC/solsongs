import type {AlbumInput, AlbumView, LyricTiming, ShareView} from '../shared/album';
import {ownTitle, parseOwnLyrics} from '../shared/ownLyrics';
import {EMPTY_ANSWERS, type AgentKey, type Answers, type OrderView, type RegenMode, type RegenView, type Take} from '../shared/catalog';

// ?mock=1: gia lap don hang (khong goi AI, khong ton tien), dung de demo giao dien.
export const MOCK = new URLSearchParams(location.search).has('mock');

const MOCK_STAGES: {stage: AgentKey; ms: number}[] = [
  {stage: 'brief', ms: 1200},
  {stage: 'lyricist', ms: 3500},
  {stage: 'critic', ms: 1500},
  {stage: 'director', ms: 1000},
  {stage: 'producer', ms: 6000},
  {stage: 'voice', ms: 5000},
  {stage: 'qc', ms: 1500},
];

const mockOrders = new Map<string, {answers: Answers; start: number}>();
const OWNER_KEY = 'solsongs_order_tokens';
type OwnedOrder = {id: string; ownerToken: string};
function ownerTokens(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(OWNER_KEY) ?? '{}') as Record<string, string>; } catch { return {}; }
}
function saveOwnerToken(id: string, token: string) {
  try { localStorage.setItem(OWNER_KEY, JSON.stringify({...ownerTokens(), [id]: token})); } catch { /* local storage can be disabled */ }
}
export function ownerTokenOf(id: string): string { return ownerTokens()[id] ?? ''; }

/** "Giong cua toi": tai mau giong khach len, tra id. */
export async function uploadVoiceSample(blob: Blob, passcode: string): Promise<string> {
  if (MOCK) {
    mockSamples.set('mocksample' + mockSamples.size.toString().padStart(14, '0'), blob);
    return [...mockSamples.keys()].pop()!;
  }
  const r = await fetch('/api/voice-sample', {
    method: 'POST',
    headers: {'Content-Type': blob.type || 'audio/webm', 'X-Passcode': passcode},
    body: blob,
  });
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as {error?: string} | null)?.error ?? `Lỗi ${r.status}`);
  return ((await r.json()) as {id: string}).id;
}
const mockSamples = new Map<string, Blob>();

/** `replaces` = id don loi khach dang gui lai: may chu an don do khoi tai khoan. */
export async function createOrder(answers: Answers, passcode: string, turnstile = '', replaces = ''): Promise<OwnedOrder> {
  if (MOCK) {
    const id = Math.random().toString(36).slice(2, 10);
    mockOrders.set(id, {answers, start: Date.now()});
    return {id, ownerToken: 'mock-owner'};
  }
  const r = await fetch('/api/orders', {
    method: 'POST', headers: {'Content-Type': 'application/json', 'X-Passcode': passcode, 'X-Turnstile': turnstile, ...(replaces ? {'X-Replaces': replaces} : {})}, body: JSON.stringify(answers),
  });
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as {error?: string} | null)?.error ?? `Lỗi ${r.status}`);
  const created = await r.json() as OwnedOrder;
  saveOwnerToken(created.id, created.ownerToken);
  return created;
}

export async function createTestFixtureOrder(passcode: string): Promise<OwnedOrder> {
  const r = await fetch('/api/test/fixture-order', {
    method: 'POST', headers: {'X-Passcode': passcode},
  });
  if (!r.ok) throw new Error(await errorOf(r));
  const created = await r.json() as OwnedOrder;
  saveOwnerToken(created.id, created.ownerToken);
  return created;
}

/** Khong mo duoc don: 403 (khong phai chu don tren trinh duyet/tai khoan nay) hoac 404 (khong co don). */
export class OrderAccessError extends Error {
  constructor(readonly status: 403 | 404) {
    super(status === 404 ? 'ORDER_NOT_FOUND' : 'ORDER_FORBIDDEN');
  }
}

export async function getOrder(id: string): Promise<OrderView> {
  if (MOCK) {
    if (id === 'mock403') throw new OrderAccessError(403);
    if (id === 'mock404') throw new OrderAccessError(404);
    return mockView(id);
  }
  // Khong co token van hoi may chu: don cu va chu don da dang nhap mo duoc khong can token
  const token = ownerTokenOf(id);
  const r = await fetch(`/api/orders/${encodeURIComponent(id)}`, {headers: token ? {'X-Order-Token': token} : {}});
  if (r.status === 403 || r.status === 404) throw new OrderAccessError(r.status);
  if (!r.ok) throw new Error(await errorOf(r));
  return r.json();
}

/** Dat thu ban acoustic (sau khi da thanh toan). Tra ve don moi nhat. */
export async function requestAcoustic(id: string, passcode: string): Promise<OrderView> {
  if (MOCK) {
    mockAcoustic.set(id, Date.now());
    return mockView(id);
  }
  const r = await fetch(`/api/orders/${id}/acoustic`, {method: 'POST', headers: {'X-Order-Token': ownerTokenOf(id)}});
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as {error?: string} | null)?.error ?? `Lỗi ${r.status}`);
  return r.json();
}

const mockAcoustic = new Map<string, number>();
const mockUnlock = new Map<string, {chosen: number; dlPaid: boolean; karaokePaid: boolean; slideshowPaid?: boolean; singPaid?: boolean}>();

const errorOf = async (r: Response) => ((await r.json().catch(() => null)) as {error?: string} | null)?.error ?? `Lỗi ${r.status}`;

export type PaymentAttemptView = {
  paymentId: string;
  orderId: string;
  txnRef: string;
  amountVnd: number;
  expiresAt: number;
  status: string;
  paymentUrl: string;
  qrContent?: string;
  qrMode?: 'merchant_hosted' | 'redirect_fallback';
  qrFallbackReason?: string;
};

/** Create a provider payment attempt; the server computes all amounts. */
export async function createPayment(id: string, chosen: number, products: ('song' | 'download' | 'acoustic' | 'karaoke' | 'slideshow' | 'sing')[], passcode: string, bankCode?: 'VNPAYQR', forceNew = false) {
  const keyName = `solsongs_payment_key_${id}_${chosen}_${[...products].sort().join('_')}_${bankCode ?? 'card'}`;
  let key = '';
  if (!forceNew) {
    try { key = sessionStorage.getItem(keyName) ?? ''; } catch { /* use one request key */ }
  }
  if (!key) {
    key = crypto.randomUUID().replace(/-/g, '');
    try { sessionStorage.setItem(keyName, key); } catch { /* idempotency still applies for this request */ }
  }
  const r = await fetch('/api/payments/vnpay/create', {
    method: 'POST', headers: {'Content-Type': 'application/json', 'X-Order-Token': ownerTokenOf(id), 'Idempotency-Key': key},
    body: JSON.stringify({orderId: id, chosen, products, ...(bankCode ? {bankCode} : {})}),
  });
  if (!r.ok) throw new Error(await errorOf(r));
  return r.json() as Promise<PaymentAttemptView>;
}

export type PaymentResultView = {
  paymentId: string; orderId: string; txnRef: string; amountVnd: number; status: string;
  responseCode: string | null; responseText: string | null; transactionNo: string | null; bankCode: string | null; payDate: string | null;
  createdAt: number; paidAt: number | null; items: {id: string; title: string; amountVnd: number}[]; songTitle: string | null;
};

/** Ket qua thanh toan cho man hinh tra ve tu VNPAY (khong can owner token). */
export async function getPaymentResult(paymentId: string): Promise<PaymentResultView> {
  const r = await fetch(`/api/payments/result/${encodeURIComponent(paymentId)}`);
  if (!r.ok) throw new Error(await errorOf(r));
  return r.json();
}

export async function getPaymentStatus(paymentId: string, orderId: string) {
  const r = await fetch(`/api/payments/status/${encodeURIComponent(paymentId)}`, {headers: {'X-Order-Token': ownerTokenOf(orderId)}});
  if (!r.ok) throw new Error(await errorOf(r));
  return r.json() as Promise<{paymentId: string; orderId: string; txnRef: string; amountVnd: number; status: string; expiresAt: number; entitlements: string[]}>;
}

export async function getPaymentReadiness() {
  const r = await fetch('/api/payments/readiness');
  if (!r.ok) return {status: 'CONFIG_REQUIRED', enabled: false, provider: 'vnpay', environment: '', simulated: false};
  return r.json() as Promise<{status: string; enabled: boolean; provider: string; environment: string; simulated: boolean}>;
}

/** Payment is never simulated in the live API path. */
export async function unlockOrder(_id: string, _o: {chosen: number; download: boolean; acoustic: boolean; karaoke: boolean; slideshow?: boolean; sing?: boolean}, _passcode: string): Promise<OrderView> {
  if (MOCK) {
    const id = _id;
    const o = _o;
    mockUnlock.set(id, {chosen: o.chosen, dlPaid: o.download, karaokePaid: o.karaoke, slideshowPaid: !!o.slideshow, singPaid: !!o.sing});
    mockPick.set(id, String(o.chosen));
    if (o.acoustic) mockAcoustic.set(id, Date.now());
    return mockView(id);
  }
  throw new Error('PAYMENT_NOT_CONFIGURED');
}

const mockPick = new Map<string, string>();

/** Doi ban gui di (link chia se, album) sau khi da mo khoa: '0', '1' hoac 'acoustic'. */
export async function pickTake(id: string, take: string, passcode: string): Promise<OrderView> {
  if (MOCK) {
    mockPick.set(id, take);
    return mockView(id);
  }
  const r = await fetch(`/api/orders/${id}/pick`, {
    method: 'POST', headers: {'Content-Type': 'application/json', 'X-Order-Token': ownerTokenOf(id)}, body: JSON.stringify({take}),
  });
  if (!r.ok) throw new Error(await errorOf(r));
  return r.json();
}

const mockRegens = new Map<string, {mode: RegenMode; at: number}[]>();
const MOCK_REGEN_MS = 7000;

/** Tao lai sau khi thanh toan: giu loi doi giai dieu ('music') hoac viet loi moi ('lyrics'). Tra ve don moi nhat. */
export async function startRegen(id: string, mode: RegenMode, passcode: string): Promise<OrderView> {
  if (MOCK) {
    const list = mockRegens.get(id) ?? [];
    if (list.length >= 2) throw new Error('Đã dùng hết lượt tạo lại.');
    mockRegens.set(id, [...list, {mode, at: Date.now()}]);
    return mockView(id);
  }
  const r = await fetch(`/api/orders/${id}/regen`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Passcode': passcode, 'X-Order-Token': ownerTokenOf(id)},
    body: JSON.stringify({mode}),
  });
  if (!r.ok) throw new Error(await errorOf(r));
  return r.json();
}

/** Mua goi tai ve sau khi da mo khoa. */
export async function buyDownload(id: string, passcode: string): Promise<OrderView> {
  if (MOCK) {
    const u = mockUnlock.get(id) ?? {chosen: 0, dlPaid: false, karaokePaid: false};
    mockUnlock.set(id, {...u, dlPaid: true});
    return mockView(id);
  }
  throw new Error('PAYMENT_NOT_CONFIGURED');
}

/** Mua karaoke sau khi da mo khoa. */
export async function buyKaraoke(id: string, passcode: string): Promise<OrderView> {
  if (MOCK) {
    const u = mockUnlock.get(id) ?? {chosen: 0, dlPaid: false, karaokePaid: false};
    mockUnlock.set(id, {...u, karaokePaid: true});
    return mockView(id);
  }
  throw new Error('PAYMENT_NOT_CONFIGURED');
}

/** Mua video anh ky niem sau khi da mo khoa (chi gia lap; that thi qua cong thanh toan). */
export async function buySlideshow(id: string): Promise<OrderView> {
  if (MOCK) {
    const u = mockUnlock.get(id) ?? {chosen: 0, dlPaid: false, karaokePaid: false};
    mockUnlock.set(id, {...u, slideshowPaid: true});
    return mockView(id);
  }
  throw new Error('PAYMENT_NOT_CONFIGURED');
}

/** Mua "Video ban hat" sau khi da mo khoa (chi gia lap). */
export async function buySing(id: string): Promise<OrderView> {
  if (!MOCK) throw new Error('PAYMENT_NOT_CONFIGURED');
  mockUnlock.set(id, {...(mockUnlock.get(id) ?? {chosen: 0, dlPaid: false, karaokePaid: false}), singPaid: true});
  return mockView(id);
}

/** Moc loi tung cau, tung chu cua 1 ban nhac. */
export async function getTiming(orderId: string, take: string, dur: number, lyrics?: OrderView['lyrics'], shareCode?: string): Promise<LyricTiming> {
  if (MOCK) return mockTiming(lyrics ?? MOCK_LYRICS ?? [], dur);
  const token = ownerTokenOf(orderId);
  const query = new URLSearchParams({take, dur: dur.toFixed(2)});
  if (shareCode) query.set('share', shareCode);
  const r = await fetch(`/api/orders/${encodeURIComponent(orderId)}/timing?${query}`, {headers: token ? {'X-Order-Token': token} : {}});
  if (!r.ok) throw new Error(await errorOf(r));
  return r.json();
}

export async function getShare(code: string): Promise<ShareView> {
  if (MOCK) {
    return {code, orderId: 'demo', title: 'Mẹ Ơi, Mừng Sinh Nhật', recipient: 'Mẹ Lan', sender: 'Con gái Mai', dedication: 'Chúc mẹ tuổi mới luôn khoẻ',
      lyrics: MOCK_LYRICS ?? [], audioUrl: '/mock/take1.mp3', coverUrl: '/mock/cover1.jpg', take: '0', dlPaid: true,
      // ?mock=1&video=1: nguoi gui da mua video anh ky niem
      ...(new URLSearchParams(location.search).has('video') ? {slideshowUrl: '/home/sample.mp4', slideshowRatio: '9:16' as const} : {}),
      // ?mock=1&sing=1: co them "Video ban hat"
      ...(new URLSearchParams(location.search).has('sing') ? {sing: {url: '/mock/sing.mp4', start: 5, end: 45}} : {})};
  }
  const r = await fetch(`/api/s/${encodeURIComponent(code)}`);
  if (!r.ok) throw new Error(await errorOf(r));
  return r.json();
}

const albumBody = (input: AlbumInput, cover: Blob | null) => {
  const fd = new FormData();
  fd.set('album', JSON.stringify(input));
  if (cover) fd.set('cover', cover, 'cover.jpg');
  return fd;
};

export async function createAlbum(input: AlbumInput, cover: Blob | null, passcode: string): Promise<{code: string; token: string}> {
  if (MOCK) return {code: 'demo123', token: 'mock'};
  const r = await fetch('/api/albums', {method: 'POST', headers: {'X-Passcode': passcode}, body: albumBody(input, cover)});
  if (!r.ok) throw new Error(await errorOf(r));
  return r.json();
}

export async function updateAlbum(code: string, token: string, input: AlbumInput, cover: Blob | null): Promise<void> {
  if (MOCK) return;
  const r = await fetch(`/api/albums/${code}`, {method: 'PUT', headers: {'X-Album-Token': token}, body: albumBody(input, cover)});
  if (!r.ok) throw new Error(await errorOf(r));
}

export async function getAlbum(code: string): Promise<AlbumView> {
  if (MOCK) {
    return {code, title: 'Bình Yên Trong Tôi', forName: 'Mẹ Lan', sub: 'Sinh nhật', theme: 'light', coverUrl: '/mock/cover1.jpg',
      tracks: [
        {orderId: 'demo', title: 'Mẹ Ơi, Mừng Sinh Nhật', recipient: 'Mẹ Lan', audioUrl: '/mock/take1.mp3', coverUrl: '/mock/cover1.jpg', take: '0', shareCode: 'demo1234', lyrics: MOCK_LYRICS ?? [], dlPaid: true},
        {orderId: 'demo2', title: 'Bàn Tay Của Mẹ', recipient: 'Mẹ Lan', audioUrl: '/mock/take2.mp3', coverUrl: '/mock/cover2.jpg', take: '1', shareCode: 'demo5678', lyrics: MOCK_LYRICS ?? [], dlPaid: false},
      ]};
  }
  const r = await fetch(`/api/a/${encodeURIComponent(code)}`);
  if (!r.ok) throw new Error(await errorOf(r));
  return r.json();
}

/** Moc uoc luong cho che do gia lap (giong uoc luong phia server). */
function mockTiming(sections: NonNullable<OrderView['lyrics']>, dur: number): LyricTiming {
  const lines = sections.flatMap(s => s.lines.map(text => ({section: s.name, text})));
  const a = dur * 0.08, b = dur * 0.94;
  const w = lines.map(l => Math.max(3, l.text.split(/\s+/).length));
  const total = w.reduce((x, y) => x + y, 0);
  let t = a;
  return {
    measured: false,
    lines: lines.map((l, i) => {
      const len = ((b - a) * w[i]) / total;
      const ws = l.text.split(/\s+/);
      const per = (len * 0.92) / ws.length;
      const out = {...l, start: t, end: t + len, words: ws.map((x, k) => ({w: x, start: t + k * per, end: t + (k + 1) * per}))};
      t += len;
      return out;
    }),
  };
}
const MOCK_ACOUSTIC_MS = 6000;

function mockView(id: string): OrderView {
  // Link ?mock=1&order=<bat ky> mo thang don da xong (tien demo)
  if (!mockOrders.has(id)) mockOrders.set(id, {answers: {...EMPTY_ANSWERS, name: 'Lan'}, start: 0});
  const o = mockOrders.get(id)!;
  // ?mock=1&order=loi... : don loi o buoc viet loi, server gui kem cau tra loi de sua va gui lai
  if (id.startsWith('loi')) return mockFailed(id);
  let t = Date.now() - o.start;
  let stage: AgentKey = 'qc';
  let done = true;
  const own = o.answers.lyricsMode === 'own';
  const ownSecs = own ? parseOwnLyrics(o.answers.ownLyrics ?? '') : [];
  const mine = !!o.answers.studio?.mine;
  for (const s of MOCK_STAGES.filter(x => (!own || (x.stage !== 'lyricist' && x.stage !== 'critic')) && (mine || x.stage !== 'voice'))) {
    if (t < s.ms) {
      stage = s.stage;
      done = false;
      break;
    }
    t -= s.ms;
  }
  const name = o.answers.studio ? '' : o.answers.name.trim() || 'Lan';
  const acAt = mockAcoustic.get(id);
  const acReady = acAt !== undefined && Date.now() - acAt >= MOCK_ACOUSTIC_MS;
  // Gia lap tao lai: dung lai 2 file mau, luot viet loi moi doi vai cau
  const regens: RegenView[] = (mockRegens.get(id) ?? []).map(g => {
    const ready = Date.now() - g.at >= MOCK_REGEN_MS;
    const lyrics = own ? ownSecs : g.mode === 'lyrics' ? MOCK_LYRICS_NEW : MOCK_LYRICS;
    return {mode: g.mode, status: ready ? 'ready' : 'running', stage: !ready && g.mode === 'lyrics' && Date.now() - g.at < 3000 ? 'lyrics' : 'music', lyrics: ready ? lyrics : null, error: null};
  });
  const extra: Take[] = regens
    .filter(g => g.status === 'ready')
    .flatMap((_, k) => [
      {audioUrl: '/mock/take2.mp3', coverUrl: '/mock/cover2.jpg', durationSec: 215, round: k + 1},
      {audioUrl: '/mock/take1.mp3', coverUrl: '/mock/cover1.jpg', durationSec: 192, round: k + 1},
    ]);
  return {
    id,
    writer: o.answers.writer,
    ownLyrics: own,
    round: 1,
    critic: done && !own ? {score: 96, issues: [], notes: []} : null,
    status: done ? 'ready' : 'running',
    stage,
    error: null,
    title: own ? ownTitle(o.answers.ownTitle ?? '', ownSecs) : 'Mẹ Ơi, Mừng Sinh Nhật',
    recipient: name,
    createdAt: o.start,
    lyrics: done ? (own ? ownSecs : MOCK_LYRICS) : null,
    takes: done
      ? [
          // Gia lap doi giong: ban "giong cua ban" la file kia de nghe thay khac
          {audioUrl: mine ? '/mock/take2.mp3' : '/mock/take1.mp3', coverUrl: '/mock/cover1.jpg', durationSec: 192, ...(mine ? {singerUrl: '/mock/take1.mp3'} : {})},
          {audioUrl: '/mock/take2.mp3', coverUrl: '/mock/cover2.jpg', durationSec: 215, ...(mine ? {singerUrl: '/mock/take1.mp3'} : {})},
          ...extra,
        ]
      : [],
    regens,
    // Gia lap: dung lai file ban 1 lam ban acoustic
    acoustic:
      acAt === undefined
        ? null
        : {status: acReady ? 'ready' : 'running', take: acReady ? {audioUrl: '/mock/take1.mp3', coverUrl: '/mock/cover1.jpg', durationSec: 192} : null, error: null},
    unlocked: mockUnlock.has(id),
    unlockedAt: mockUnlock.has(id) ? Date.now() : null,
    chosen: mockUnlock.get(id)?.chosen ?? null,
    pick: mockUnlock.has(id) ? (mockPick.get(id) ?? String(mockUnlock.get(id)?.chosen ?? 0)) : null,
    dlPaid: !!mockUnlock.get(id)?.dlPaid,
    karaokePaid: !!mockUnlock.get(id)?.karaokePaid,
    karaokeFree: false,
    slideshowPaid: !!mockUnlock.get(id)?.slideshowPaid,
    singPaid: !!mockUnlock.get(id)?.singPaid,
    shareCode: mockUnlock.has(id) ? 'demo1234' : null,
    sender: o.answers.sender || 'Con gái Mai',
    dedication: o.answers.dedication || 'Chúc mẹ tuổi mới luôn khoẻ',
    occasion: o.answers.studio ? '' : 'Sinh nhật',
    emailStatus: 'sent',
    emailError: null,
    myVoice: mine,
    voiceFailed: false,
  };
}

function mockFailed(id: string): OrderView {
  const answers: Answers = {
    ...EMPTY_ANSWERS, rel: 'me', name: 'Lan', occ: 'sinh_nhat', genre: 'ballad', voice: 'female',
    qualities: 'Hiền, hay cười, nấu ăn ngon', memories: 'Mẹ chở con đi học dưới mưa', dedication: 'Chúc mẹ tuổi mới luôn khoẻ', sender: 'Con gái Mai',
  };
  return {
    ...mockView(`done-${id}`),
    id, status: 'failed', stage: 'lyricist', error: 'Hệ thống tạo nhạc đang tạm gián đoạn. Bạn thử lại sau ít phút nhé.',
    title: null, lyrics: null, takes: [], critic: null, unlocked: false, unlockedAt: null, chosen: null, pick: null, shareCode: null,
    answers,
  };
}

const MOCK_LYRICS: OrderView['lyrics'] = [
  {name: 'Verse 1', kind: 'verse', lines: [
    'Sáng nay nắng vàng trên hiên nhà',
    'Con nhớ bàn tay mẹ hiền hoà',
    'Bao năm tóc mẹ thêm sợi bạc',
    'Vẫn dịu dàng như những ngày xa',
  ]},
  {name: 'Pre-Chorus', kind: 'prechorus', lines: [
    'Ngày mẹ sinh ra, ngày con biết thương',
    'Một lời cảm ơn, gửi trọn yêu thương',
  ]},
  {name: 'Chorus', kind: 'chorus', lines: [
    'Mẹ Lan ơi, mừng sinh nhật mẹ',
    'Con hát bài này thay lời con nhé',
    'Dẫu mai đi xa trăm ngàn lối rẽ',
    'Lòng con vẫn về bên mẹ Lan ơi',
  ]},
  {name: 'Verse 2', kind: 'verse', lines: [
    'Nhớ bát canh chua chiều mưa bay',
    'Nhớ tiếng ru hời bên vai gầy',
    'Con lớn lên trong vòng tay ấy',
    'Hôm nay con muốn nói điều này',
  ]},
  {name: 'Chorus', kind: 'chorus', lines: [
    'Mẹ Lan ơi, mừng sinh nhật mẹ',
    'Con hát bài này thay lời con nhé',
    'Dẫu mai đi xa trăm ngàn lối rẽ',
    'Lòng con vẫn về bên mẹ Lan ơi',
  ]},
  {name: 'Outro', kind: 'outro', lines: ['Mẹ Lan ơi, con thương mẹ nhiều']},
];

const MOCK_LYRICS_NEW: OrderView['lyrics'] = [
  {name: 'Verse 1', kind: 'verse', lines: ['Đèn khuya hắt bóng mẹ bên hiên', 'Nồi cháo nhỏ thơm cả một miền', 'Con ôn bài mà lòng thấy ấm', 'Vì có mẹ ngồi lặng thật yên']},
  {name: 'Chorus', kind: 'chorus', lines: ['Mẹ Lan ơi, bát cháo năm nào', 'Theo con đi qua bao ngọt ngào', 'Hôm nay con hát mừng tuổi mẹ', 'Cảm ơn mẹ đã thức cùng con']},
];

/** Karaoke cua 1 ban: nhac nen (bo giong) dang tach hay da xong. */
export type KaraokeView = {
  status: 'none' | 'preparing' | 'ready' | 'failed';
  error: string | null;
  /** Moc loi: dang do / da do that / dung uoc luong (do khong duoc). */
  timing: 'measuring' | 'measured' | 'estimated';
  /** Link beat WAV da ky ten (chi co khi status = ready). */
  beatUrl?: string | null;
};
const mockKaraoke = new Map<string, number>();
const MOCK_KARAOKE_MS = 5000;

/** Hoi trang thai karaoke; chua co thi server bat dau tach nhac nen. `retry` sau khi loi. */
export async function getKaraoke(id: string, take: string, retry = false): Promise<KaraokeView> {
  if (MOCK) {
    const k = `${id}/${take}`;
    if (!mockKaraoke.has(k)) mockKaraoke.set(k, Date.now());
    const t = Date.now() - mockKaraoke.get(k)!;
    return {status: t >= MOCK_KARAOKE_MS ? 'ready' : 'preparing', error: null, timing: t >= MOCK_KARAOKE_MS * 1.6 ? 'measured' : 'measuring', beatUrl: '/mock/take2.mp3'};
  }
  const r = await fetch(`/api/orders/${id}/karaoke?take=${take}${retry ? '&retry=1' : ''}`, {headers: {'X-Order-Token': ownerTokenOf(id)}});
  if (!r.ok) throw new Error(await errorOf(r));
  return r.json();
}

/** File WAV nhac nen. Gia lap: dung file mau (con giong). */

/** Che do gia lap: cac don da tao trong phien nay (cho trang tai khoan). */
export function mockSongs(): OrderView[] {
  return [...mockOrders.keys()].reverse().map(mockView);
}

/** Bao cao bai hat vi pham tu trang nguoi nhan (/s, /a). */
export async function sendReport(r: {share: string; reason: string; note: string; email: string}, turnstile: string): Promise<void> {
  if (MOCK) return new Promise(res => setTimeout(res, 500));
  const res = await fetch('/api/reports', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Turnstile': turnstile}, body: JSON.stringify(r)});
  if (!res.ok) throw new Error(await errorOf(res));
}
