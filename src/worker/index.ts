import type {ChatThread} from '../shared/chat';
import {actionPage, applyAction, cleanReport, createReport, ReportError, sendReportMail, verifyAction} from './reports';
import {cutPreview, PREVIEW_FROM} from './mp3Preview';
import {Hono, type Context} from 'hono';
import {deleteCookie, getCookie, setCookie} from 'hono/cookie';
import {addMember, convCount, directWith, findUser, listConvs, postMessage, setListening, thread, toggleHeart} from './chat';
import {AuthError, claimIds, DAILY_ORDER_LIMIT, endSession, ordersToday, REMEMBER_SEC, renameUser, requestCode, SESSION_COOKIE, sessionUser, verifyCode} from './auth';
import type {Answers} from '../shared/catalog';
import {isMvTier, type MvRatio} from '../shared/mv';
import {advanceMv, approveMv, createMv, getMvRow, sweepMv, toMvView} from './mv';
import {albumView, createAlbum, parseAlbumInput, updateAlbum} from './album';
import {
  appOrigin,
  advance, advanceAcoustic, advanceRegen, lyricsOf, startRegen, sentTake, type OrderRow, createOrder, deliverReadyEmail, retryReadyEmail, getByShareCode, getRow, pickTake, shareView, startAcoustic, sweep, toView, validateAnswers,
  type Env,
} from './pipeline';
import {kickSync, linesOf, songTiming} from './timing';
import {canSync, sweepSync, syncResult} from './lyricSync';
import {advanceBeat, beatResponse, beatView, sweepBeat} from './karaoke';
import {songReadyEmail} from './email';
import {storyTimeline} from './mvStory';
import {sharePage} from './sharePreview';
import {hasSample, SAMPLE_MAX_BYTES, saveSample, svcConfigured} from './myVoice';
import {amountOf, createVnpayUrl, formatVnpayDate, generateVnpayQr, normalizeSelection, paymentConfig, paymentIdFromOrderInfo, paymentOrderInfo, paymentRef, providerPaid, queryVnpayTransaction, refundVnpayTransaction, verifyVnpay, type ProductId} from './payment';
import {ipnIpAllowed, logVnpay} from './vnpayGuard';
import {createAttempt, findPayment, hasEntitlement, ownedProducts, paymentItemsByAttempt, paymentStatus, settlePayment} from './paymentRepository';
import {taggedMp3} from './download';
import {TURNSTILE_FAIL, TURNSTILE_HEADER, turnstileOk} from './turnstile';
import {CLAIM_FILE_TTL_MS, ClaimError, checkFiles, cleanClaim, createClaim, sendClaimMails} from './claims';
import {cancelDelete, changeEmail, createExport, exportResponse, type Purpose, privacyView, requestDelete, sendActionCode, setPhone, sweepPrivacy} from './privacy';
import {recordTerms} from './auth';
import {addPhoto, advanceSlides, photoResponse, sharedRatio, SlideError, slidesView, startRender, sweepSlides, updateCfg, videoResponse} from './slideshow';
import type {SlideRatio} from '../shared/slideshow';

const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const MAX_COVER_BYTES = 6 * 1024 * 1024;
const COVER_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const passOk = (env: Env, header: string | undefined) => !env.POC_PASSCODE || header?.trim() === env.POC_PASSCODE;
const DENIED = 'Hãy đăng nhập để tiếp tục.';
/** REQUIRE_LOGIN = '0': tam tat bat buoc dang nhap (cho sep test), tao bai bang ma truy cap PoC nhu truoc. */
const loginRequired = (env: Env) => env.REQUIRE_LOGIN !== '0';
const tokenMatches = (a: string | undefined, b: string | null | undefined) => !!a && !!b && a.length === b.length && [...a].reduce((d, ch, i) => d | ch.charCodeAt(0) ^ b.charCodeAt(i), 0) === 0;
const MEDIA_URL_TTL_MS = 30 * 60_000;
const encoder = new TextEncoder();
const hex = (bytes: Uint8Array) => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
async function mediaSignature(ownerToken: string, key: string, expires: number): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey('raw', encoder.encode(ownerToken), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(`${key}\n${expires}`))));
}
async function signedMediaUrl(env: Env, row: OrderRow, path: string | null, signedKey?: string): Promise<string | null> {
  if (!path) return null;
  const match = /^\/api\/media\/([A-Za-z0-9_/-]+)$/.exec(path);
  if (!match) return path;
  const expires = Date.now() + MEDIA_URL_TTL_MS;
  const sig = await mediaSignature(row.owner_token, signedKey ?? match[1], expires);
  return `${path}?expires=${expires}&sig=${sig}`;
}
async function ownerView(env: Env, row: OrderRow) {
  const view = toView(row);
  const products = await ownedProducts(env.DB, row.id);
  const takes = await Promise.all(view.takes.map(async (take, i) => ({
    ...take,
    audioUrl: products.includes('song') ? await signedMediaUrl(env, row, take.audioUrl) : null,
    coverUrl: await signedMediaUrl(env, row, take.coverUrl),
    previewUrl: await signedMediaUrl(env, row, `/api/media/preview/${row.id}/${i}`, `preview/${row.id}/${i}`),
    downloadUrl: products.includes('song') && products.includes('download') ? await signedMediaUrl(env, row, `/api/media/download/${row.id}/${i}`, `download/${row.id}/${i}`) : null,
  })));
  const acoustic = view.acoustic?.take ? {...view.acoustic, take: {...view.acoustic.take,
    audioUrl: products.includes('song') && products.includes('acoustic') ? await signedMediaUrl(env, row, view.acoustic.take.audioUrl) : null,
    coverUrl: await signedMediaUrl(env, row, view.acoustic.take.coverUrl),
    downloadUrl: products.includes('song') && products.includes('download') && products.includes('acoustic') ? await signedMediaUrl(env, row, `/api/media/download/${row.id}/acoustic`, `download/${row.id}/acoustic`) : null,
  }} : view.acoustic;
  return {...view, takes, acoustic, slideshowPaid: products.includes('slideshow'), shareRemoved: !!row.removed_at};
}
async function verifyMediaSig(row: OrderRow, key: string, expires: number, sig: string): Promise<boolean> {
  if (!Number.isSafeInteger(expires) || expires < Date.now() || expires > Date.now() + MEDIA_URL_TTL_MS + 60_000 || !/^[0-9a-f]{64}$/i.test(sig)) return false;
  return tokenMatches(sig.toLowerCase(), await mediaSignature(row.owner_token, key, expires));
}
/**
 * Orders created before owner tokens existed (migration 0009_order_owner_tokens, applied 2026-12-17 08:51:48 UTC).
 * Their tokens were backfilled at random and no browser holds them, so they stay open by id as they always were.
 */
const OWNER_TOKEN_SINCE = Date.UTC(2026, 11, 17, 8, 51, 48);
/** Chu don: co owner token (trinh duyet tao don), dang nhap dung tai khoan so huu don, hoac don cu truoc khi co token. */
function isOwner(token: string | undefined, email: string | null | undefined, row: {owner_token: string | null; owner_email: string | null; created_at: number} | null | undefined) {
  if (!row) return false;
  if (row.created_at < OWNER_TOKEN_SINCE) return true;
  return tokenMatches(token, row.owner_token) || (!!email && !!row.owner_email && email === row.owner_email);
}
async function ownerOk(c: Ctx, id: string) {
  const row = await c.env.DB.prepare('SELECT owner_token, owner_email, created_at FROM orders WHERE id = ?').bind(id).first<{owner_token: string | null; owner_email: string | null; created_at: number}>();
  if (!row) return false;
  return isOwner(c.req.header('X-Order-Token'), row.owner_email ? (await me(c))?.email : null, row);
}

type Ctx = Context<{Bindings: Env}>;
const app = new Hono<{Bindings: Env}>();

/** Tai khoan dang dang nhap (cookie phien), null neu chua. */
const me = (c: Ctx) => sessionUser(c.env, getCookie(c, SESSION_COOKIE));
const reqMeta = (c: Ctx) => ({ip: c.req.header('CF-Connecting-IP') ?? null, ua: c.req.header('User-Agent') ?? null});
const PENDING_DELETE = 'Tài khoản đang chờ xoá. Huỷ yêu cầu xoá trong trang Tài khoản để tiếp tục dùng Solsong.';

/**
 * Viec ton tien / doi trang thai don: can dang nhap (ma truy cap PoC van dung duoc cho nguoi van hanh).
 * Don da co chu thi chi chu don duoc lam.
 */
async function denied(c: Ctx): Promise<string | null> {
  const pass = c.env.POC_PASSCODE;
  if (pass && c.req.header('X-Passcode')?.trim() === pass) return null;
  const u = await me(c);
  if (!u) return DENIED;
  if (u.deleteAt) return PENDING_DELETE;
  const id = c.req.param('id');
  if (id && c.req.path.startsWith('/api/orders/')) {
    const row = await getRow(c.env, id);
    if (row?.owner_email && row.owner_email !== u.email) return 'Bài hát này thuộc tài khoản khác.';
  }
  return null;
}

function setSession(c: Ctx, token: string, remember: boolean) {
  setCookie(c, SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    ...(remember ? {maxAge: REMEMBER_SEC} : {}),
  });
}

const authFail = (c: Ctx, e: unknown) =>
  e instanceof AuthError ? c.json({error: e.message}, e.status) : c.json({error: 'Có lỗi, thử lại sau ít phút.'}, 500);

// ── Tai khoan (v3.2): dang nhap bang ma 6 so qua email ──
app.post('/api/auth/code', async c => {
  const b = (await c.req.json().catch(() => ({}))) as {email?: unknown};
  // Chong bot gui ma hang loat toi email nguoi khac
  if (!(await turnstileOk(c.env, c.req.header(TURNSTILE_HEADER), c.req.header('CF-Connecting-IP')))) return c.json({error: TURNSTILE_FAIL}, 403);
  try {
    return c.json(await requestCode(c.env, b.email));
  } catch (e) {
    return authFail(c, e);
  }
});

app.post('/api/auth/verify', async c => {
  const b = (await c.req.json().catch(() => ({}))) as {email?: unknown; code?: unknown; name?: unknown; remember?: unknown; ids?: unknown; accept?: unknown};
  try {
    const r = await verifyCode(c.env, b, reqMeta(c));
    await claimIds(c.env, r.user.email, b.ids);
    setSession(c, r.token, r.remember);
    return c.json({user: r.user});
  } catch (e) {
    return authFail(c, e);
  }
});

app.post('/api/auth/logout', async c => {
  await endSession(c.env, getCookie(c, SESSION_COOKIE));
  deleteCookie(c, SESSION_COOKIE, {path: '/', secure: true});
  return c.json({ok: true});
});

app.get('/api/me', async c => {
  const u = await me(c);
  const requireLogin = loginRequired(c.env);
  const turnstileSiteKey = c.env.TURNSTILE_SECRET ? c.env.TURNSTILE_SITE_KEY ?? null : null;
  return u ? c.json({user: u, convs: await convCount(c.env, u.email), requireLogin, turnstileSiteKey}) : c.json({user: null, requireLogin, turnstileSiteKey});
});

// ── Tro chuyen (v3.2) ──
app.get('/api/chat', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  return c.json(await listConvs(c.env, u));
});

app.get('/api/chat/users', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  return c.json({user: await findUser(c.env, c.req.query('email'))});
});

app.post('/api/chat/direct', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  const b = (await c.req.json().catch(() => ({}))) as {email?: unknown};
  try {
    return c.json({id: await directWith(c.env, u, b.email)});
  } catch (e) {
    return authFail(c, e);
  }
});

/**
 * Bai hat trong tin nhan: link nhac/anh bia co chu ky cua chu bai (nguoi nhan khong phai chu bai).
 * Da thanh toan: ca bai. Chua: doan nghe thu 40 giay.
 */
async function signChat(env: Env, t: ChatThread): Promise<ChatThread> {
  const rows = new Map<string, Promise<{row: OrderRow | null; products: string[]}>>();
  const load = (id: string) => {
    if (!rows.has(id)) rows.set(id, getRow(env, id).then(async row => ({row, products: row ? await ownedProducts(env.DB, id) : []})));
    return rows.get(id)!;
  };
  for (const m of t.messages) {
    const s = m.song;
    if (!s) continue;
    const {row, products} = await load(s.orderId);
    if (!row) {
      s.audioUrl = null;
      s.coverUrl = null;
      continue;
    }
    const take = /^\/api\/media\/audio\/[^/]+\/([^/?]+)/.exec(s.audioUrl ?? '')?.[1] ?? null;
    s.full = products.includes('song') && (take !== 'acoustic' || products.includes('acoustic'));
    s.audioUrl = !take ? null
      : s.full ? await signedMediaUrl(env, row, s.audioUrl)
      : /^\d+$/.test(take) ? await signedMediaUrl(env, row, `/api/media/preview/${row.id}/${take}`, `preview/${row.id}/${take}`)
      : null;
    s.coverUrl = await signedMediaUrl(env, row, s.coverUrl);
  }
  return t;
}

app.get('/api/chat/:conv', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  try {
    return c.json(await signChat(c.env, await thread(c.env, u, c.req.param('conv'))));
  } catch (e) {
    return authFail(c, e);
  }
});

app.post('/api/chat/:conv/members', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  const b = (await c.req.json().catch(() => ({}))) as {email?: unknown};
  try {
    await addMember(c.env, u, c.req.param('conv'), b.email);
    return c.json(await signChat(c.env, await thread(c.env, u, c.req.param('conv'))));
  } catch (e) {
    return authFail(c, e);
  }
});

app.post('/api/chat/:conv/messages', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  const b = (await c.req.json().catch(() => ({}))) as {type?: unknown; text?: unknown; orderId?: unknown};
  try {
    await postMessage(c.env, u, c.req.param('conv'), b);
    return c.json(await signChat(c.env, await thread(c.env, u, c.req.param('conv'))));
  } catch (e) {
    return authFail(c, e);
  }
});

app.post('/api/chat/:conv/listen', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  const b = (await c.req.json().catch(() => ({}))) as {title?: unknown};
  await setListening(c.env, u, c.req.param('conv'), b.title);
  return c.json({ok: true});
});

app.post('/api/chat/messages/:msg/heart', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  try {
    await toggleHeart(c.env, u, c.req.param('msg'));
    return c.json({ok: true});
  } catch (e) {
    return authFail(c, e);
  }
});

app.post('/api/me', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  const b = (await c.req.json().catch(() => ({}))) as {name?: unknown};
  try {
    return c.json({user: await renameUser(c.env, u.email, b.name, reqMeta(c))});
  } catch (e) {
    return authFail(c, e);
  }
});

// ── Du lieu ca nhan (src/worker/privacy.ts) ──
app.get('/api/privacy', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  return c.json(await privacyView(c.env, u));
});

/** Dong y Dieu khoan + Chinh sach bao mat (tai khoan cu chua dong y, hoac phien ban moi). */
app.post('/api/privacy/terms', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  const b = (await c.req.json().catch(() => ({}))) as {accept?: unknown};
  if (b.accept !== true) return c.json({error: 'Hãy tích ô đồng ý.'}, 400);
  await recordTerms(c.env, u.email, reqMeta(c));
  return c.json({ok: true});
});

app.post('/api/privacy/phone', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  const b = (await c.req.json().catch(() => ({}))) as {phone?: unknown};
  try {
    await setPhone(c.env, u, b.phone, reqMeta(c));
    return c.json(await privacyView(c.env, u));
  } catch (e) {
    return authFail(c, e);
  }
});

/** Gui ma xac nhan: purpose = email (kem newEmail) | export | delete. */
app.post('/api/privacy/code', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  const b = (await c.req.json().catch(() => ({}))) as {purpose?: unknown; newEmail?: unknown};
  const purpose = b.purpose as Purpose;
  if (!['email', 'export', 'delete'].includes(String(purpose))) return c.json({error: 'Thao tác không hợp lệ.'}, 400);
  if (u.deleteAt && purpose !== 'export') return c.json({error: PENDING_DELETE}, 403);
  try {
    return c.json(await sendActionCode(c.env, u, purpose, b.newEmail));
  } catch (e) {
    return authFail(c, e);
  }
});

app.post('/api/privacy/email', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  const b = (await c.req.json().catch(() => ({}))) as {code?: unknown};
  try {
    await changeEmail(c.env, u, b.code, reqMeta(c));
    return c.json({ok: true});
  } catch (e) {
    return authFail(c, e);
  }
});

app.post('/api/privacy/export', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  const b = (await c.req.json().catch(() => ({}))) as {code?: unknown};
  try {
    return c.json(await createExport(c.env, u, b.code, reqMeta(c)));
  } catch (e) {
    return authFail(c, e);
  }
});

/** Link tai ban sao (trong email va tab Quyen rieng tu): token trong link, het han sau 72 gio. */
app.get('/api/privacy/export/:id', async c => {
  const r = await exportResponse(c.env, c.req.param('id'), c.req.query('k') ?? '');
  return r ?? c.html('<!doctype html><meta charset="utf-8"><p style="font-family:sans-serif">Link tải đã hết hạn hoặc không đúng. Vào Tài khoản → Dữ liệu &amp; quyền riêng tư để tạo bản sao mới.</p>', 404);
});

app.post('/api/privacy/delete', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  const b = (await c.req.json().catch(() => ({}))) as {code?: unknown; confirm?: unknown};
  if (b.confirm !== true) return c.json({error: 'Hãy tích ô xác nhận.'}, 400);
  try {
    return c.json({deleteAt: await requestDelete(c.env, u, b.code, reqMeta(c))});
  } catch (e) {
    return authFail(c, e);
  }
});

app.post('/api/privacy/delete/cancel', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  await cancelDelete(c.env, u, reqMeta(c));
  return c.json({ok: true});
});

/** Thu vien: moi don cua tai khoan, moi nhat truoc. `ids` = cac bai tao tren trinh duyet nay truoc khi co tai khoan. */
app.post('/api/me/songs', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  const b = (await c.req.json().catch(() => ({}))) as {ids?: unknown};
  await claimIds(c.env, u.email, b.ids);
  const {results} = await c.env.DB.prepare('SELECT * FROM orders WHERE owner_email = ? AND replaced_by IS NULL ORDER BY created_at DESC LIMIT 100').bind(u.email).all<OrderRow>();
  // Link nhac/anh bia co chu ky nhu trang bai hat: link tran bi /api/media tu choi
  return c.json({songs: await Promise.all(results.map(r => ownerView(c.env, r)))});
});

/** Sau khi mo khoa / doi ban gui di: do truoc moc loi that cho ban do (dung cho trang nghe, video lyric). */
async function syncSent(env: Env, row: OrderRow) {
  if (!row.lyrics || row.stage !== 'ready' || !row.unlocked_at) return;
  const take = sentTake(row);
  if (take === 'acoustic' && JSON.parse(row.acoustic ?? '{}').status !== 'ready') return;
  await kickSync(env, row.id, take, lyricsOf(row, take)).catch(() => {});
}

/** Loi cua 1 ban nhac (cron dung de day buoc do moc). Ban tao lai co the co loi rieng. */
async function orderLines(env: Env, orderId: string, take: string) {
  const row = await getRow(env, orderId);
  return row?.lyrics ? linesOf(lyricsOf(row, take)) : null;
}

/** "Giong cua toi": luu mau giong khach (body la file am thanh). Cung cong vao nhu tao bai. */
app.post('/api/voice-sample', async c => {
  const u = await me(c);
  if (!u && (loginRequired(c.env) || !c.env.POC_PASSCODE || !passOk(c.env, c.req.header('X-Passcode')))) {
    return c.json({error: loginRequired(c.env) ? DENIED : 'Mã truy cập chưa đúng.'}, 401);
  }
  if (!svcConfigured(c.env)) return c.json({error: 'Tính năng giọng của bạn đang tạm đóng.'}, 503);
  const type = (c.req.header('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
  if (!type.startsWith('audio/') && type !== 'video/webm' && type !== 'video/mp4') return c.json({error: 'Tệp không phải âm thanh.'}, 415);
  const body = await c.req.arrayBuffer();
  if (body.byteLength < 2_000) return c.json({error: 'Bản thu quá ngắn.'}, 400);
  if (body.byteLength > SAMPLE_MAX_BYTES) return c.json({error: 'Bản thu quá lớn (tối đa 8 MB).'}, 413);
  const id = await saveSample(c.env, body, type.startsWith('video/') ? type.replace('video/', 'audio/') : type);
  return c.json({id});
});

app.post('/api/orders', async c => {
  // Moi bai ton tien that: bat buoc dang nhap, gioi han so bai moi ngay cho moi tai khoan
  const u = await me(c);
  // Luon phai xac minh email (= dang nhap) truoc khi tao bai: chong spam, email chi gui toi dia chi da xac minh, bai gan vao tai khoan
  if (!u) return c.json({error: 'Hãy xác minh email trước khi tạo bài.'}, 401);
  if (u.deleteAt) return c.json({error: PENDING_DELETE}, 403);
  // Tat dang nhap bat buoc (PoC): them ma truy cap cua nguoi van hanh
  if (!loginRequired(c.env) && (!c.env.POC_PASSCODE || !passOk(c.env, c.req.header('X-Passcode')))) {
    return c.json({error: 'Mã truy cập chưa đúng.'}, 401);
  }
  // Chong bot tao bai hang loat (moi bai ton tien that)
  if (!(await turnstileOk(c.env, c.req.header(TURNSTILE_HEADER), c.req.header('CF-Connecting-IP')))) return c.json({error: TURNSTILE_FAIL}, 403);
  if (u && DAILY_ORDER_LIMIT > 0 && (await ordersToday(c.env, u.email)) >= DAILY_ORDER_LIMIT) {
    return c.json({error: `Mỗi tài khoản tạo tối đa ${DAILY_ORDER_LIMIT} bài trong 24 giờ. Thử lại sau nhé.`}, 429);
  }
  const a = (await c.req.json().catch(() => null)) as Answers | null;
  if (!a) return c.json({error: 'Dữ liệu không hợp lệ.'}, 400);
  // Email "bai hat da xong" chi gui toi email da xac minh, khong tin email client gui len
  a.email = u.email;
  const err = validateAnswers(a);
  if (err) return c.json({error: err}, 400);
  if (a.studio?.mine && !(await hasSample(c.env, a.studio.mine.sample))) return c.json({error: 'Mẫu giọng đã hết hạn, bạn thu lại giúp nhé.'}, 400);
  try {
    const order = await createOrder(c.env, a, u?.email ?? null);
    // Gui lai tu bai loi: don loi cu (cua chinh tai khoan nay) an khoi danh sach, khong tinh vao gioi han ngay
    const replaces = c.req.header('X-Replaces')?.trim();
    if (replaces && /^[A-Za-z0-9_-]{1,40}$/.test(replaces)) {
      await c.env.DB.prepare("UPDATE orders SET replaced_by = ? WHERE id = ? AND owner_email = ? AND stage = 'failed' AND replaced_by IS NULL")
        .bind(order.id, replaces, u.email).run();
    }
    return c.json(order);
  } catch (e) {
    return c.json({error: e instanceof Error ? e.message : String(e)}, 400);
  }
});

// Controlled UAT fixture creation: strictly restricted to test/local environments + valid POC_PASSCODE.
// Never available in production; never calls paid music generation APIs; issues a fresh random owner_token.
app.post('/api/test/fixture-order', async c => {
  const appEnv = String(c.env.APP_ENV ?? '');
  if (appEnv !== 'test' && appEnv !== 'local') return c.notFound();
  const pass = c.env.POC_PASSCODE;
  if (!pass || c.req.header('X-Passcode')?.trim() !== pass) {
    return c.json({error: 'Mã truy cập kiểm thử không đúng.'}, 403);
  }
  const id = `uat${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const ownerToken = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
  const now = Date.now();
  const copyBlob = async (srcKeys: string[], dstKey: string) => {
    for (const src of srcKeys) {
      const {value, metadata} = await c.env.BLOBS.getWithMetadata<{contentType?: string}>(src, 'arrayBuffer');
      if (value) {
        await c.env.BLOBS.put(dstKey, value, {metadata: {contentType: metadata?.contentType ?? 'audio/mpeg'}});
        return true;
      }
    }
    return false;
  };
  await Promise.all([
    copyBlob(['fixture/preview/0', 'preview/accept20261206a/0'], `preview/${id}/0`),
    copyBlob(['fixture/preview/1', 'preview/accept20261206a/1'], `preview/${id}/1`),
    copyBlob(['fixture/audio/0', 'audio/accept20261206a/0'], `audio/${id}/0`),
    copyBlob(['fixture/audio/1', 'audio/accept20261206a/1'], `audio/${id}/1`),
  ]);
  const brief = JSON.stringify({
    name: 'Người thương (UAT)',
    sender: 'Solsong UAT',
    dedication: 'Đơn hàng mẫu kiểm thử thanh toán VNPAY Sandbox',
    occLabel: 'UAT',
    memories: [],
    voice: 'female',
  });
  const lyrics = JSON.stringify({
    sections: [
      {name: 'Verse 1', kind: 'verse', lines: ['Chiều nghiêng nắng nhẹ qua khung cửa nhỏ', 'Gửi trao giai điệu riêng cho người thương']},
      {name: 'Chorus', kind: 'chorus', lines: ['Một khúc ca vang lên giữa ngày xanh', 'Lưu giữ kỷ niệm chẳng phai theo năm tháng']},
      {name: 'Verse 2', kind: 'verse', lines: ['Dù mai sau phố xá có đổi thay', 'Vẫn còn đây giai điệu của riêng mình']},
    ],
  });
  const takes = JSON.stringify([
    {audioUrl: `/api/media/audio/${id}/0`, coverUrl: '/og-image.png', durationSec: 100},
    {audioUrl: `/api/media/audio/${id}/1`, coverUrl: '/og-image.png', durationSec: 100},
  ]);
  await c.env.DB.prepare(
    'INSERT INTO orders (id,created_at,updated_at,stage,writer,answers,brief,round,lyrics,title,takes,cost_usd,llm_tokens,email_status,owner_token) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
  ).bind(id, now, now, 'ready', 'sol', '{}', brief, 0, lyrics, 'Giai điệu dành tặng bạn (UAT)', takes, 0, 0, 'skipped', ownerToken).run();
  return c.json({id, ownerToken});
});

// Recovery by shared passcode is intentionally disabled: it cannot prove ownership of a specific order.
app.post('/api/orders/:id/owner-token', c => c.json({error: 'OWNER_TOKEN_RECOVERY_DISABLED'}, 410));

app.get('/api/orders/:id', async c => {
  const id = c.req.param('id');
  // Khong co don: 404 de trang hien "Khong tim thay" thay vi "Chua mo duoc"
  if (!(await c.env.DB.prepare('SELECT 1 FROM orders WHERE id = ?').bind(id).first())) return c.json({error: 'Không tìm thấy đơn.'}, 404);
  if (!await ownerOk(c, id)) return c.json({error: 'Không có quyền xem đơn này.'}, 403);
  // Chay buoc tiep theo ngay trong request (viet loi co the mat ~40s), cron lo don bi bo do
  await advance(c.env, id);
  await advanceAcoustic(c.env, id);
  await advanceRegen(c.env, id);
  let row = await getRow(c.env, id);
  if (!row) return c.json({error: 'Không tìm thấy đơn.'}, 404);
  if (row.stage === 'ready' && ['pending', 'unconfigured', 'sending'].includes(row.email_status)) {
    await deliverReadyEmail(c.env, id);
    row = (await getRow(c.env, id)) ?? row;
  }
  return c.json(await ownerView(c.env, row));
});

/** Gui lai email bai hat (can ma truy cap). */
app.post('/api/orders/:id/email/retry', async c => {
  {
    const no = await denied(c);
    if (no) return c.json({error: no}, 403);
  }
  const id = c.req.param('id');
  if (!await ownerOk(c, id)) return c.json({error: 'Không có quyền dùng đơn này.'}, 403);
  try {
    await retryReadyEmail(c.env, id);
    const row = await getRow(c.env, id);
    return row ? c.json(await ownerView(c.env, row)) : c.json({error: 'Không tìm thấy đơn.'}, 404);
  } catch (e) {
    return c.json({error: e instanceof Error ? e.message : String(e)}, 400);
  }
});

// Ban acoustic mua kem: goi Suno that nen can ma truy cap nhu khi tao don
app.post('/api/orders/:id/acoustic', async c => {
  {
    const no = await denied(c);
    if (no) return c.json({error: no}, 403);
  }
  const id = c.req.param('id');
  if (!await ownerOk(c, id)) return c.json({error: 'Không có quyền dùng đơn này.'}, 403);
  if (!await hasEntitlement(c.env.DB, id, 'acoustic')) return c.json({error: 'ACOUSTIC_NOT_PURCHASED'}, 403);
  try {
    await startAcoustic(c.env, id);
  } catch (e) {
    return c.json({error: e instanceof Error ? e.message : String(e)}, 400);
  }
  const row = await getRow(c.env, id);
  return row ? c.json(await ownerView(c.env, row)) : c.json({error: 'Không tìm thấy đơn.'}, 404);
});

// Tao lai sau khi thanh toan (2 luot, moi luot 2 ban): goi LLM/Suno that nen can ma truy cap
app.post('/api/orders/:id/regen', async c => {
  {
    const no = await denied(c);
    if (no) return c.json({error: no}, 403);
  }
  const id = c.req.param('id');
  if (!await ownerOk(c, id)) return c.json({error: 'Không có quyền dùng đơn này.'}, 403);
  const b = (await c.req.json().catch(() => ({}))) as {mode?: unknown};
  if (b.mode !== 'music' && b.mode !== 'lyrics') return c.json({error: 'Cách tạo lại không hợp lệ.'}, 400);
  try {
    await startRegen(c.env, id, b.mode);
  } catch (e) {
    return c.json({error: e instanceof Error ? e.message : String(e)}, 400);
  }
  // Viet loi moi mat ~30-60s: chay sau khi tra loi, cron / lan hoi sau lam tiep neu bi ngat
  c.executionCtx.waitUntil(advanceRegen(c.env, id));
  const row = await getRow(c.env, id);
  return row ? c.json(await ownerView(c.env, row)) : c.json({error: 'Không tìm thấy đơn.'}, 404);
});

// Legacy simulated checkout is deliberately disabled; only verified provider settlement grants entitlement.
app.post('/api/orders/:id/unlock', c => c.json({error: 'PAYMENT_DISABLED'}, 503));

app.get('/api/payments/readiness', c => {
  const readiness = paymentConfig(c.env as unknown as Record<string, unknown>);
  return c.json({status: readiness.status, enabled: readiness.enabled, provider: readiness.provider, environment: readiness.environment});
});

app.post('/api/payments/vnpay/create', async c => {
  const readiness = paymentConfig(c.env as unknown as Record<string, unknown>);
  if (!readiness.enabled || !readiness.config) return c.json({error: readiness.status === 'DISABLED' ? 'PAYMENT_DISABLED' : 'PAYMENT_NOT_CONFIGURED'}, 503);
  const body = await c.req.json().catch(() => null) as {orderId?: unknown; chosen?: unknown; products?: unknown; bankCode?: unknown} | null;
  if (!body || typeof body.orderId !== 'string' || typeof body.chosen !== 'number' || !Array.isArray(body.products)) return c.json({error: 'Yêu cầu thanh toán không hợp lệ.'}, 400);
  const order = await getRow(c.env, body.orderId);
  if (!order || order.stage !== 'ready') return c.json({error: 'Bài hát chưa sẵn sàng.'}, 409);
  if (!isOwner(c.req.header('X-Order-Token'), order.owner_email ? (await me(c))?.email : null, order)) return c.json({error: 'Không có quyền thanh toán đơn này.'}, 403);
  const takes = order.takes ? JSON.parse(order.takes) as unknown[] : [];
  const owned = await ownedProducts(c.env.DB, order.id);
  let items;
  try { items = normalizeSelection({chosen: body.chosen, products: body.products}, takes.length, owned); }
  catch (e) { return c.json({error: e instanceof Error ? e.message : 'Lựa chọn không hợp lệ.'}, 400); }
  const amount = amountOf(items);
  if (body.bankCode !== undefined && body.bankCode !== null && body.bankCode !== 'VNPAYQR') return c.json({error: 'Phương thức thanh toán không hợp lệ.'}, 400);
  const idempotencyKey = c.req.header('Idempotency-Key')?.trim() ?? '';
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(idempotencyKey)) return c.json({error: 'Idempotency-Key không hợp lệ.'}, 400);
  const now = Date.now();
  const paymentId = crypto.randomUUID().replace(/-/g, '');
  const txnRef = paymentRef();
  const expiryMinutes = Math.min(60, Math.max(5, Number(c.env.VNPAY_PAYMENT_EXPIRY_MINUTES ?? 15) || 15));
  const attempt = await createAttempt(c.env.DB, {
    paymentId, orderId: order.id, environment: readiness.environment, tmnCode: readiness.config.tmnCode,
    txnRef, idempotencyKey, amount, chosen: body.chosen, now, expiresAt: now + expiryMinutes * 60_000,
    items: items.map(i => ({id: i.id, title: i.title, amount: i.unitAmount})),
  });
  if (!attempt) return c.json({error: 'Không thể tạo giao dịch.'}, 500);
  const snapItems = await paymentItemsByAttempt(c.env.DB, attempt.payment_id);
  if (attempt.amount_vnd !== amount || attempt.chosen !== body.chosen || snapItems.length !== items.length || snapItems.some(i => !items.some(x => x.id === i.product_id && x.unitAmount === i.unit_amount_vnd))) return c.json({error: 'Idempotency-Key đã được dùng cho lựa chọn khác.'}, 409);
  if (!['CREATED', 'PENDING'].includes(attempt.status) || attempt.expires_at <= now) return c.json({error: 'Giao dịch không còn hiệu lực, hãy tạo lần thử mới.'}, 409);
  const ipAddress = c.req.header('CF-Connecting-IP') ?? '127.0.0.1';
  const url = await createVnpayUrl(readiness.config, {
    paymentRef: attempt.txn_ref, amountVnd: attempt.amount_vnd, orderInfo: paymentOrderInfo(attempt.payment_id),
    ipAddress, bankCode: body.bankCode === 'VNPAYQR' ? 'VNPAYQR' : undefined, now: new Date(now), expiresInMinutes: expiryMinutes,
  });
  let qrContent: string | undefined;
  let qrMode: 'merchant_hosted' | 'redirect_fallback' | undefined;
  let qrFallbackReason: string | undefined;
  if (body.bankCode === 'VNPAYQR') {
    const qr = await generateVnpayQr(readiness.config, {
      paymentRef: attempt.txn_ref, amountVnd: attempt.amount_vnd, orderInfo: paymentOrderInfo(attempt.payment_id),
      ipAddress, now: new Date(now), expiresInMinutes: expiryMinutes,
    });
    if (qr.ok) {
      qrContent = qr.qrContent;
      qrMode = 'merchant_hosted';
    } else {
      qrMode = 'redirect_fallback';
      qrFallbackReason = qr.message;
    }
  }
  await c.env.DB.prepare("UPDATE payment_attempts SET status = 'PENDING' WHERE payment_id = ? AND status = 'CREATED'").bind(attempt.payment_id).run();
  return c.json({
    paymentId: attempt.payment_id, orderId: order.id, txnRef: attempt.txn_ref, status: 'PENDING',
    amountVnd: attempt.amount_vnd, expiresAt: attempt.expires_at, paymentUrl: url,
    ...(qrContent ? {qrContent} : {}), ...(qrMode ? {qrMode} : {}), ...(qrFallbackReason ? {qrFallbackReason} : {}),
  });
});


app.get('/api/payments/status/:paymentId', async c => {
  const status = await paymentStatus(c.env.DB, c.req.param('paymentId'));
  if (!status) return c.json({error: 'Không tìm thấy giao dịch.'}, 404);
  const order = await getRow(c.env, status.order_id);
  if (!order || !isOwner(c.req.header('X-Order-Token'), order.owner_email ? (await me(c))?.email : null, order)) return c.json({error: 'Không có quyền xem giao dịch này.'}, 403);
  return c.json({paymentId: status.payment_id, orderId: status.order_id, txnRef: status.txn_ref, amountVnd: status.amount_vnd, currency: status.currency, status: status.status, createdAt: status.created_at, expiresAt: status.expires_at, paidAt: status.paid_at, responseCode: status.response_code, entitlements: await ownedProducts(c.env.DB, order.id)});
});

const PRODUCT_ORDER = ['song', 'download', 'acoustic', 'karaoke', 'slideshow'];
/** Mo ta ma phan hoi VNPAY (vnp_ResponseCode) cho man hinh ket qua. */
const VNPAY_RESPONSE_TEXT: Record<string, string> = {
  '00': 'Giao dịch thành công',
  '07': 'Trừ tiền thành công, giao dịch bị nghi ngờ (liên quan tới lừa đảo, giao dịch bất thường)',
  '09': 'Thẻ/Tài khoản chưa đăng ký dịch vụ InternetBanking tại ngân hàng',
  '10': 'Xác thực thông tin thẻ/tài khoản không đúng quá 3 lần',
  '11': 'Đã hết hạn chờ thanh toán',
  '12': 'Thẻ/Tài khoản bị khóa',
  '13': 'Nhập sai mật khẩu xác thực giao dịch (OTP)',
  '24': 'Khách hàng đã hủy giao dịch',
  '51': 'Tài khoản không đủ số dư để thực hiện giao dịch',
  '65': 'Tài khoản đã vượt quá hạn mức giao dịch trong ngày',
  '75': 'Ngân hàng thanh toán đang bảo trì',
  '79': 'Nhập sai mật khẩu thanh toán quá số lần quy định',
  '99': 'Lỗi không xác định',
};

// Man hinh ket qua thanh toan cho khach (sau Return URL). Khong can owner token: paymentId la chuoi ngau nhien 128 bit
// chi co trong link VNPAY tra ve, va chi tra thong tin hien thi (khong co link nhac / quyen su dung).
app.get('/api/payments/result/:paymentId', async c => {
  const paymentId = c.req.param('paymentId');
  if (!/^[0-9a-f]{32}$/i.test(paymentId)) return c.json({error: 'Mã thanh toán không hợp lệ.'}, 400);
  const status = await paymentStatus(c.env.DB, paymentId);
  if (!status) return c.json({error: 'Không tìm thấy giao dịch.'}, 404);
  const order = await getRow(c.env, status.order_id);
  const items = (await paymentItemsByAttempt(c.env.DB, paymentId)) as unknown as {product_id: string; title_snapshot: string; unit_amount_vnd: number}[];
  const row = await c.env.DB.prepare('SELECT provider_transaction_no FROM payment_attempts WHERE payment_id = ?').bind(paymentId).first<{provider_transaction_no: string | null}>();
  // Ngan hang + thoi gian thanh toan lay tu ban tin IPN/Return da ky (nhat ky VNPAY)
  const log = await c.env.DB.prepare(`SELECT request FROM vnpay_logs WHERE txn_ref = ? AND direction = 'in' AND request LIKE '%vnp_SecureHash%' ORDER BY (endpoint = 'ipn') DESC, created_at DESC LIMIT 1`)
    .bind(status.txn_ref).first<{request: string}>().catch(() => null);
  const q = new URLSearchParams(log?.request ?? '');
  const code = status.response_code ?? (status.status === 'EXPIRED' ? '11' : null);
  return c.json({
    paymentId, orderId: status.order_id, txnRef: status.txn_ref, amountVnd: status.amount_vnd, status: status.status,
    responseCode: code, responseText: code ? VNPAY_RESPONSE_TEXT[code] ?? `Mã lỗi ${code}` : null,
    transactionNo: row?.provider_transaction_no && row.provider_transaction_no !== '0' ? row.provider_transaction_no : null,
    bankCode: q.get('vnp_BankCode'), payDate: q.get('vnp_PayDate'), createdAt: status.created_at, paidAt: status.paid_at,
    items: [...items].sort((x: {product_id: string}, y: {product_id: string}) => PRODUCT_ORDER.indexOf(x.product_id) - PRODUCT_ORDER.indexOf(y.product_id)).map((i: {product_id: string; title_snapshot: string; unit_amount_vnd: number}) => ({id: i.product_id, title: i.title_snapshot, amountVnd: i.unit_amount_vnd})),
    songTitle: order?.title ?? null,
  });
});

// Browser return is display-only: verify the signed response, then redirect for status lookup.
// Moi request VNPAY goi vao (IPN, Return URL) deu ghi nhat ky: IP, du lieu, ket qua. IPN chi nhan tu IP VNPAY,
// va moi loi ngoai le o IPN tra RspCode 99 (HTTP 200) theo yeu cau nghiem thu.
app.use('/api/payments/vnpay/*', async (c, next) => {
  const url = new URL(c.req.url);
  const endpoint = url.pathname.endsWith('/ipn') ? 'ipn' : url.pathname.endsWith('/return') ? 'return' : null;
  if (!endpoint) return next();
  const ip = c.req.header('CF-Connecting-IP') ?? null;
  const ipAllowed = endpoint === 'ipn' ? ipnIpAllowed(c.env, ip) : null;
  const entry = {direction: 'in' as const, endpoint, ip, ipAllowed, txnRef: url.searchParams.get('vnp_TxnRef'), request: url.search};
  if (endpoint === 'ipn' && !ipAllowed) {
    const body = {RspCode: '99', Message: 'IP not allowed'};
    await logVnpay(c.env.DB, {...entry, httpStatus: 403, response: JSON.stringify(body)});
    return c.json(body, 403);
  }
  let error: string | null = null;
  try {
    await next();
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  if (c.error) error = c.error.message;
  if (endpoint === 'ipn' && (error || c.res.status !== 200)) {
    // Loi ngoai le / chua cau hinh: VNPAY can HTTP 200 + RspCode 99 de biet ma goi lai
    c.res = new Response(JSON.stringify({RspCode: '99', Message: 'Unknown error'}), {status: 200, headers: {'Content-Type': 'application/json'}});
  }
  const response = c.res.headers.get('Location') ? `redirect ${c.res.headers.get('Location')}` : await c.res.clone().text().catch(() => '');
  await logVnpay(c.env.DB, {...entry, httpStatus: c.res.status, response, error});
});

app.get('/api/payments/vnpay/return', async c => {
  const params = new URL(c.req.url).searchParams;
  const readiness = paymentConfig(c.env as unknown as Record<string, unknown>);
  const base = c.env.APP_BASE_URL;
  if (!base) return c.text('Payment result unavailable.', 503);
  if (!readiness.enabled || !readiness.config || params.get('vnp_TmnCode') !== readiness.config.tmnCode || !(await verifyVnpay(params, readiness.config.hashSecret))) {
    return c.text('Payment result could not be verified.', 400);
  }
  const paymentId = paymentIdFromOrderInfo(params.get('vnp_OrderInfo') ?? '');
  if (!paymentId) return c.text('Payment result is invalid.', 400);
  const status = await paymentStatus(c.env.DB, paymentId);
  if (!status) return c.text('Payment result is unknown.', 404);
  const amount = Number(params.get('vnp_Amount'));
  const protocolValid = (!params.has('vnp_Version') || params.get('vnp_Version') === '2.1.0') &&
    (!params.has('vnp_Command') || params.get('vnp_Command') === 'pay') &&
    (!params.has('vnp_CurrCode') || params.get('vnp_CurrCode') === 'VND');
  if (!protocolValid || params.get('vnp_TxnRef') !== status.txn_ref || !Number.isSafeInteger(amount) || amount !== status.amount_vnd * 100) {
    return c.text('Payment result is invalid.', 400);
  }
  // Sandbox: IPN URL dang ky tren cong VNPAY test chi tro ve 1 worker, nen worker khac khong nhan IPN.
  // Return URL da ky dung chu ky + dung so tien nen chot luon (eventId trung dinh dang IPN de khong chot 2 lan).
  if ((c.env.VNPAY_ENV ?? 'test') === 'test' && providerPaid(params)) {
    const attempt = await findPayment(c.env.DB, status.txn_ref);
    if (attempt && attempt.status !== 'PAID' && attempt.status !== 'FAILED') {
      const rc = params.get('vnp_ResponseCode') ?? '';
      const ts = params.get('vnp_TransactionStatus') ?? '';
      const txnNo = params.get('vnp_TransactionNo') || '0';
      await settlePayment(c.env.DB, attempt, {eventId: `${status.txn_ref}:${txnNo}:${rc}:${ts}`, responseCode: rc, transactionStatus: ts, transactionNo: txnNo, amount: attempt.amount_vnd, now: Date.now()});
    }
  }
  const target = new URL('/', base);
  target.searchParams.set('paymentId', paymentId);
  target.searchParams.set('orderId', status.order_id);
  return c.redirect(target.toString(), 303);
});

// Provider-facing IPN: verify signed values against the immutable attempt before atomic settlement.
app.get('/api/payments/vnpay/ipn', async c => {
  const params = new URL(c.req.url).searchParams;
  const fail = (code: string, message: string, status: 200 | 503 = 200) => c.json({RspCode: code, Message: message}, status);
  const readiness = paymentConfig(c.env as unknown as Record<string, unknown>);
  if (!readiness.enabled || !readiness.config) return fail('99', 'Payment not configured', 503);
  if (!(await verifyVnpay(params, readiness.config.hashSecret))) return fail('97', 'Invalid signature');
  if (params.get('vnp_TmnCode') !== readiness.config.tmnCode) return fail('97', 'Invalid terminal');
  const protocolValid = (!params.has('vnp_Version') || params.get('vnp_Version') === '2.1.0') &&
    (!params.has('vnp_Command') || params.get('vnp_Command') === 'pay') &&
    (!params.has('vnp_CurrCode') || params.get('vnp_CurrCode') === 'VND');
  if (!protocolValid) return fail('04', 'Invalid protocol data');
  const txnRef = params.get('vnp_TxnRef') ?? '';
  const attempt = await findPayment(c.env.DB, txnRef);
  if (!attempt) return fail('01', 'Order not found');
  const amount = Number(params.get('vnp_Amount'));
  if (!Number.isSafeInteger(amount) || amount !== attempt.amount_vnd * 100 || params.get('vnp_TmnCode') !== attempt.tmn_code) {
    return fail('04', 'Invalid amount');
  }
  if (attempt.status === 'PAID' || attempt.status === 'FAILED') {
    return fail('02', 'Order already confirmed');
  }
  const responseCode = params.get('vnp_ResponseCode') ?? '';
  const transactionStatus = params.get('vnp_TransactionStatus') ?? '';
  const txnNo = params.get('vnp_TransactionNo') || '0';
  const items = await paymentItemsByAttempt(c.env.DB, attempt.payment_id);
  if (providerPaid(params)) {
    if (items.some((item: {product_id: ProductId}) => item.product_id === 'download') && !await hasEntitlement(c.env.DB, attempt.order_id, 'song') && !items.some((item: {product_id: ProductId}) => item.product_id === 'song')) return fail('04', 'Invalid product set');
    const ok = await settlePayment(c.env.DB, attempt, {eventId: `${txnRef}:${txnNo}:${responseCode}:${transactionStatus}`, responseCode, transactionStatus, transactionNo: txnNo, amount: attempt.amount_vnd, now: Date.now()});
    return ok ? fail('00', 'Confirm Success') : fail('04', 'Payment requires review');
  }
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT OR IGNORE INTO payment_events(event_id, payment_id, txn_ref, event_type, response_code, transaction_status, amount_vnd, received_at) VALUES (?, ?, ?, 'IPN', ?, ?, ?, ?)`)
      .bind(`${txnRef}:${txnNo}:${responseCode}:${transactionStatus}`, attempt.payment_id, txnRef, responseCode, transactionStatus, amount / 100, Date.now()),
    c.env.DB.prepare(`UPDATE payment_attempts SET status = CASE WHEN status = 'PAID' THEN 'PAID' ELSE 'FAILED' END, provider_transaction_no = COALESCE(provider_transaction_no, ?), response_code = ?, transaction_status = ? WHERE payment_id = ? AND status IN ('CREATED','PENDING')`)
      .bind(txnNo, responseCode, transactionStatus, attempt.payment_id),
  ]);
  return fail('00', 'Confirm Success');
});

// Admin-only VNPAY QueryDr (reconciliation) & Refund endpoints, strictly gated by POC_PASSCODE + audit logged.
app.post('/api/admin/payments/querydr', async c => {
  const pass = c.env.POC_PASSCODE;
  if (!pass || c.req.header('X-Passcode')?.trim() !== pass) return c.json({error: 'ADMIN_UNAUTHORIZED'}, 403);
  const readiness = paymentConfig(c.env as unknown as Record<string, unknown>);
  if (!readiness.config || !readiness.queryUrl) return c.json({error: 'PAYMENT_NOT_CONFIGURED'}, 503);
  const body = await c.req.json().catch(() => null) as {txnRef?: unknown; orderInfo?: unknown} | null;
  const txnRef = typeof body?.txnRef === 'string' ? body.txnRef.trim() : '';
  if (!txnRef) return c.json({error: 'Thiếu mã giao dịch txnRef.'}, 400);
  const attempt = await findPayment(c.env.DB, txnRef);
  if (!attempt) return c.json({error: 'Không tìm thấy giao dịch.'}, 404);
  const row = await c.env.DB.prepare('SELECT created_at FROM payment_attempts WHERE payment_id = ?').bind(attempt.payment_id).first<{created_at: number}>();
  const transactionDate = formatVnpayDate(new Date(row?.created_at ?? Date.now()));
  const ipAddress = c.req.header('CF-Connecting-IP') ?? '127.0.0.1';
  const orderInfo = typeof body?.orderInfo === 'string' && body.orderInfo.trim() ? body.orderInfo.trim().slice(0, 255) : `QueryDr ${txnRef}`;
  const result = await queryVnpayTransaction(readiness.config, readiness.queryUrl, {
    txnRef, transactionDate, ipAddress, orderInfo, transactionNo: attempt.provider_transaction_no ?? undefined,
  });
  await logVnpay(c.env.DB, {direction: 'out', endpoint: 'querydr', txnRef, request: JSON.stringify({txnRef, transactionDate, orderInfo, requestId: result.requestId}),
    httpStatus: result.httpStatus, response: JSON.stringify(result.body)});
  const now = Date.now();
  const rspCode = String(result.body.vnp_ResponseCode ?? '');
  const txnStatus = String(result.body.vnp_TransactionStatus ?? '');
  let reconciled = false;
  if (result.signatureValid && rspCode === '00' && txnStatus === '00' && attempt.status !== 'PAID') {
    const txnNo = String(result.body.vnp_TransactionNo ?? '0');
    const amount = Number(result.body.vnp_Amount);
    if (Number.isSafeInteger(amount) && amount === attempt.amount_vnd * 100) {
      reconciled = await settlePayment(c.env.DB, attempt, {
        eventId: `querydr:${txnRef}:${txnNo}:${rspCode}:${txnStatus}`,
        responseCode: rspCode, transactionStatus: txnStatus, transactionNo: txnNo, amount: attempt.amount_vnd, now,
      });
    }
  }
  await c.env.DB.prepare('INSERT INTO payment_audit_logs(audit_id, actor, action, payment_id, created_at, safe_metadata) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), 'admin', 'QUERYDR', attempt.payment_id, now, JSON.stringify({
      requestId: result.requestId, httpStatus: result.httpStatus, signatureValid: result.signatureValid,
      vnp_ResponseCode: rspCode, vnp_TransactionStatus: txnStatus, reconciled,
    })).run();
  const latest = await findPayment(c.env.DB, txnRef);
  return c.json({
    ok: result.httpStatus === 200 && rspCode === '00',
    signatureValid: result.signatureValid,
    reconciled,
    attemptStatus: latest?.status ?? attempt.status,
    provider: {
      vnp_ResponseCode: rspCode,
      vnp_Message: result.body.vnp_Message ?? null,
      vnp_TransactionStatus: txnStatus || null,
      vnp_TransactionNo: result.body.vnp_TransactionNo ?? null,
      vnp_Amount: result.body.vnp_Amount ?? null,
      vnp_BankCode: result.body.vnp_BankCode ?? null,
      vnp_PayDate: result.body.vnp_PayDate ?? null,
    },
  });
});

app.post('/api/admin/payments/refund', async c => {
  const pass = c.env.POC_PASSCODE;
  if (!pass || c.req.header('X-Passcode')?.trim() !== pass) return c.json({error: 'ADMIN_UNAUTHORIZED'}, 403);
  const readiness = paymentConfig(c.env as unknown as Record<string, unknown>);
  if (!readiness.config || !readiness.queryUrl) return c.json({error: 'PAYMENT_NOT_CONFIGURED'}, 503);
  const body = await c.req.json().catch(() => null) as {txnRef?: unknown; amountVnd?: unknown; transactionType?: unknown; createBy?: unknown; reason?: unknown} | null;
  const txnRef = typeof body?.txnRef === 'string' ? body.txnRef.trim() : '';
  if (!txnRef) return c.json({error: 'Thiếu mã giao dịch txnRef.'}, 400);
  const attempt = await findPayment(c.env.DB, txnRef);
  if (!attempt) return c.json({error: 'Không tìm thấy giao dịch.'}, 404);
  if (attempt.status !== 'PAID') return c.json({error: 'Chỉ hỗ trợ hoàn tiền cho giao dịch đã thanh toán (PAID).'}, 409);
  const transactionType = body?.transactionType === '03' ? '03' : '02';
  const amountVnd = body?.amountVnd === undefined ? attempt.amount_vnd : Number(body.amountVnd);
  if (!Number.isSafeInteger(amountVnd) || amountVnd <= 0 || amountVnd > attempt.amount_vnd) return c.json({error: 'Số tiền hoàn không hợp lệ.'}, 400);
  if (transactionType === '02' && amountVnd !== attempt.amount_vnd) return c.json({error: 'Hoàn toàn phần (02) phải bằng đúng số tiền giao dịch.'}, 400);
  const createBy = typeof body?.createBy === 'string' && body.createBy.trim() ? body.createBy.trim().slice(0, 100) : 'admin';
  const orderInfo = typeof body?.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 255) : `Refund ${txnRef}`;
  const row = await c.env.DB.prepare('SELECT created_at FROM payment_attempts WHERE payment_id = ?').bind(attempt.payment_id).first<{created_at: number}>();
  const transactionDate = formatVnpayDate(new Date(row?.created_at ?? Date.now()));
  const ipAddress = c.req.header('CF-Connecting-IP') ?? '127.0.0.1';
  const result = await refundVnpayTransaction(readiness.config, readiness.queryUrl, {
    txnRef, amountVnd, transactionType, transactionDate, createBy, ipAddress, orderInfo, transactionNo: attempt.provider_transaction_no ?? undefined,
  });
  await logVnpay(c.env.DB, {direction: 'out', endpoint: 'refund', txnRef, request: JSON.stringify({txnRef, amountVnd, transactionType, transactionDate, createBy, orderInfo, requestId: result.requestId}),
    httpStatus: result.httpStatus, response: JSON.stringify(result.body)});
  const now = Date.now();
  const rspCode = String(result.body.vnp_ResponseCode ?? '');
  const nextStatus = result.signatureValid && rspCode === '00' ? (transactionType === '02' ? 'REFUNDED' : 'PARTIALLY_REFUNDED') : attempt.status;
  if (nextStatus !== attempt.status) {
    await c.env.DB.prepare('UPDATE payment_attempts SET status = ? WHERE payment_id = ? AND status = ?').bind(nextStatus, attempt.payment_id, 'PAID').run();
  }
  await c.env.DB.prepare('INSERT INTO payment_audit_logs(audit_id, actor, action, payment_id, created_at, safe_metadata) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), createBy, 'REFUND', attempt.payment_id, now, JSON.stringify({
      requestId: result.requestId, httpStatus: result.httpStatus, signatureValid: result.signatureValid,
      transactionType, amountVnd, vnp_ResponseCode: rspCode, nextStatus,
    })).run();
  return c.json({
    ok: result.httpStatus === 200 && result.signatureValid && rspCode === '00',
    signatureValid: result.signatureValid,
    attemptStatus: nextStatus,
    provider: {
      vnp_ResponseCode: rspCode,
      vnp_Message: result.body.vnp_Message ?? null,
      vnp_TransactionStatus: result.body.vnp_TransactionStatus ?? null,
      vnp_TransactionNo: result.body.vnp_TransactionNo ?? null,
    },
  });
});

// Legacy simulated add-on purchase is disabled.
app.post('/api/orders/:id/download', c => c.json({error: 'PAYMENT_DISABLED'}, 503));



app.post('/api/orders/:id/pick', async c => {
  {
    const no = await denied(c);
    if (no) return c.json({error: no}, 403);
  }
  const id = c.req.param('id');
  if (!await ownerOk(c, id)) return c.json({error: 'Không có quyền sửa đơn này.'}, 403);
  const b = (await c.req.json().catch(() => ({}))) as {take?: unknown};
  try {
    await pickTake(c.env, id, String(b.take ?? ''));
  } catch (e) {
    return c.json({error: e instanceof Error ? e.message : String(e)}, 400);
  }
  const row = await getRow(c.env, id);
  if (row) c.executionCtx.waitUntil(syncSent(c.env, row));
  return row ? c.json(await ownerView(c.env, row)) : c.json({error: 'Không tìm thấy đơn.'}, 404);
});


/** Tai MP3 co metadata (ten bai, Solsong, anh bia, loi) cua 1 ban: can da mua goi tai ve. */
app.get('/api/orders/:id/mp3/:take', async c => {
  const {id, take} = c.req.param();
  const row = await getRow(c.env, id);
  if (!row || !await hasEntitlement(c.env.DB, id, 'song') || !await hasEntitlement(c.env.DB, id, 'download')) return c.json({error: 'Mua gói tải về để tải file này.'}, 403);
  const file = await taggedMp3(c.env, row, take);
  if (!file) return c.json({error: 'Không tìm thấy file nhạc.'}, 404);
  const ascii = file.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^\x20-\x7e]/g, '');
  return new Response(file.data, {
    headers: {
      'Content-Type': 'audio/mpeg',
      'Content-Length': String(file.data.byteLength),
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      'Cache-Control': 'private, max-age=3600',
    },
  });
});

// Karaoke mua qua cong thanh toan (san pham 'karaoke'); mua gia lap da tat.
app.post('/api/orders/:id/karaoke', c => c.json({error: 'PAYMENT_DISABLED'}, 503));

/** Moc loi cua 1 ban nhac. `dur` la do dai file nhac trinh duyet do duoc (de uoc luong khi khong co Whisper). */
app.get('/api/orders/:id/timing', async c => {
  const id = c.req.param('id');
  const row = await getRow(c.env, id);
  const shareCode = c.req.query('share');
  const sharedRow = shareCode ? await getByShareCode(c.env, shareCode) : null;
  if (!row || (sharedRow?.id !== id && !isOwner(c.req.header('X-Order-Token'), row.owner_email ? (await me(c))?.email : null, row))) return c.json({error: 'Không có quyền xem mốc lời.'}, 403);
  if (!row?.lyrics || row.stage !== 'ready') return c.json({error: 'Bài hát chưa xong.'}, 404);
  const take = c.req.query('take') ?? '0';
  const dur = Number(c.req.query('dur'));
  if (!/^(\d|acoustic)$/.test(take) || !(dur > 10 && dur < 900)) return c.json({error: 'Tham số không hợp lệ.'}, 400);
  if (sharedRow && (sharedRow.id !== id || sentTake(sharedRow) !== take)) return c.json({error: 'Không có quyền xem mốc lời.'}, 403);
  return c.json(await songTiming(c.env, row.id, take, dur, lyricsOf(row, take), p => c.executionCtx.waitUntil(p)));
});

/** Karaoke (mien phi sau khi mo khoa): trang thai nhac nen cua 1 ban; chua co thi bat dau tach. `retry=1` thu lai sau khi loi. */
app.get('/api/orders/:id/karaoke', async c => {
  const row = await getRow(c.env, c.req.param('id'));
  if (!row || !isOwner(c.req.header('X-Order-Token'), row.owner_email ? (await me(c))?.email : null, row)) return c.json({error: 'Không có quyền dùng đơn này.'}, 403);
  if (!row.lyrics || row.stage !== 'ready') return c.json({error: 'Bài hát chưa xong.'}, 404);
  if (!row.unlocked_at || !row.karaoke_paid) return c.json({error: 'Mua karaoke để dùng tính năng này.'}, 403);
  const take = c.req.query('take') ?? '0';
  if (!/^(\d|acoustic)$/.test(take)) return c.json({error: 'Tham số không hợp lệ.'}, 400);
  // Link beat ky ten theo owner token (the <a download> khong gui header duoc)
  const beatPath = `/api/karaoke/${row.id}/${take}/beat.wav`;
  const beatUrl = row.owner_token ? await signedMediaUrl(c.env, row, beatPath, `beat/${row.id}/${take}`) : null;
  // Moc loi: video va LRC/SRT cho do xong (measured); do khong duoc thi dung uoc luong (estimated)
  const sync = canSync(c.env) ? await syncResult(c.env, row.id, take) : null;
  const timing = !canSync(c.env) ? 'estimated' : !sync || sync.state === 'running' ? 'measuring' : sync.timed ? 'measured' : 'estimated';
  const cur = {...(await beatView(c.env, row.id, take)), timing};
  if (cur.status === 'ready') {
    if (timing === 'measuring') c.executionCtx.waitUntil(kickSync(c.env, row.id, take, lyricsOf(row, take)).catch(() => {}));
    return c.json({...cur, beatUrl});
  }
  // Thu lai: gui lai ngay (nhanh) de lan hoi sau khong doc phai trang thai loi cu
  if (cur.status === 'failed') return c.json(c.req.query('retry') === '1' ? {...(await advanceBeat(c.env, row.id, take, true)), timing} : cur);
  // Bat dau do moc loi neu chua co (video karaoke can moc tung chu); nhac nen dung chung lan tach giong do
  c.executionCtx.waitUntil(
    kickSync(c.env, row.id, take, lyricsOf(row, take))
      .catch(() => {})
      .then(() => advanceBeat(c.env, row.id, take))
      .catch(() => {}),
  );
  return c.json({...cur, status: 'preparing'});
});

app.get('/api/karaoke/:id/:take/beat.wav', async c => {
  const {id, take} = c.req.param();
  const row = await getRow(c.env, id);
  if (!row?.unlocked_at || !row.karaoke_paid) return c.notFound();
  if (!/^(\d|acoustic)$/.test(take) || !await verifyMediaSig(row, `beat/${id}/${take}`, Number(c.req.query('expires')), c.req.query('sig') ?? '')) return c.json({error: 'MEDIA_ACCESS_DENIED'}, 403);
  const res = await beatResponse(c.env, id, take, `${(row.title ?? 'Solsong').replace(/[\\/:*?"<>|]+/g, ' ').trim()} - beat karaoke.wav`);
  return res ?? c.notFound();
});

/** Email "bai hat da xong" cho khach: {subject, preheader, html, text}. `?format=html` tra thang HTML de xem thu. */
app.get('/api/orders/:id/email', async c => {
  const id = c.req.param('id');
  if (!await ownerOk(c, id)) return c.json({error: 'Không có quyền xem đơn này.'}, 403);
  const row = await getRow(c.env, id);
  if (!row) return c.json({error: 'Không tìm thấy đơn.'}, 404);
  const v = toView(row);
  if (v.status !== 'ready') return c.json({error: 'Bài hát chưa xong.'}, 409);
  const u = new URL(c.req.url);
  // Link trong email luon tro ve ten mien chinh, tru khi chay local
  const origin = /^(localhost|127\.0\.0\.1)$/.test(u.hostname) ? u.origin : appOrigin(c.env);
  const mail = songReadyEmail(v, origin);
  return c.req.query('format') === 'html' ? c.html(mail.html) : c.json(mail);
});

// Trang nghe cong khai cho nguoi nhan
app.get('/api/s/:code', async c => {
  const row = await getByShareCode(c.env, c.req.param('code'));
  if (!row) {
    // Bai bi go do bao cao vi pham: trang nghe hien man "khong con kha dung"
    const gone = await c.env.DB.prepare('SELECT 1 FROM orders WHERE share_code = ? AND removed_at IS NOT NULL').bind(c.req.param('code')).first();
    return gone ? c.json({error: 'REMOVED'}, 410) : c.json({error: 'Không tìm thấy bài hát.'}, 404);
  }
  const key = `audio/${row.id}/${sentTake(row)}`;
  const expires = Date.now() + MEDIA_URL_TTL_MS;
  const sig = await mediaSignature(row.owner_token, key, expires);
  // Video anh ky niem: chu bai da mua va bat "Hien tren trang nguoi nhan"
  const ratio = (await hasEntitlement(c.env.DB, row.id, 'slideshow')) ? sharedRatio(row) : null;
  const slideshowUrl = ratio ? `/api/slides/${row.id}/video/${ratio.replace(':', 'x')}?share=${encodeURIComponent(row.share_code!)}` : null;
  return c.json({...shareView(row), audioUrl: `/api/media/audio/${row.id}/${sentTake(row)}?expires=${expires}&sig=${sig}&share=${encodeURIComponent(row.share_code!)}`,
    slideshowUrl, slideshowRatio: ratio});
});

// ── Bao cao bai hat vi pham (trang /s va /a) ──
app.post('/api/reports', async c => {
  if (!(await turnstileOk(c.env, c.req.header(TURNSTILE_HEADER), c.req.header('CF-Connecting-IP')))) return c.json({error: TURNSTILE_FAIL}, 403);
  try {
    const saved = await createReport(c.env, cleanReport(await c.req.json().catch(() => null)), c.req.header('CF-Connecting-IP') ?? null);
    if (saved) c.executionCtx.waitUntil(sendReportMail(c.env, saved).catch(() => {}));
    return c.json({ok: true});
  } catch (e) {
    if (e instanceof ReportError) return c.json({error: e.message}, e.status);
    return c.json({error: 'Chưa gửi được báo cáo, bạn thử lại sau ít phút nhé.'}, 500);
  }
});
/** Link Go bai / Khong vi pham trong email cho team: GET hien trang xac nhan, POST moi lam. */
const reportAct = async (c: Ctx, run: boolean) => {
  const q = new URL(c.req.url).search.slice(1);
  const v = await verifyAction(c.env, c.req.query('o') ?? '', c.req.query('a') ?? '', Number(c.req.query('e')), c.req.query('s') ?? '');
  if (!v) return c.html('<!doctype html><meta charset="utf-8"><p style="font-family:Arial">Link không hợp lệ hoặc đã hết hạn.</p>', 403);
  if (run) await applyAction(c.env, v.row, v.act);
  return c.html(actionPage(run ? (await getRow(c.env, v.row.id))! : v.row, v.act, run, q), 200, {'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store'});
};
app.get('/api/reports/act', c => reportAct(c, false));
app.post('/api/reports/act', c => reportAct(c, true));

// ── Video anh ky niem (slideshow, mua them) ──
const slideSigner = (row: OrderRow) => async (path: string, key: string) => {
  const expires = Date.now() + MEDIA_URL_TTL_MS;
  return `${path}?expires=${expires}&sig=${await mediaSignature(row.owner_token, key, expires)}`;
};
const ratioParam = (x: string): SlideRatio | null => (x === '9x16' ? '9:16' : x === '16x9' ? '16:9' : null);
const slideFail = (c: Ctx, e: unknown) =>
  e instanceof SlideError ? c.json({error: e.message}, e.status) : c.json({error: 'Có lỗi, bạn thử lại sau ít phút nhé.'}, 500);
/** Chu don da mua video anh. Tra row hoac loi. */
async function slideOwner(c: Ctx): Promise<OrderRow | Response> {
  const row = await getRow(c.env, c.req.param('id')!);
  if (!row || !isOwner(c.req.header('X-Order-Token'), row.owner_email ? (await me(c))?.email : null, row)) return c.json({error: 'Không có quyền dùng đơn này.'}, 403);
  if (!row.unlocked_at || !(await hasEntitlement(c.env.DB, row.id, 'slideshow'))) return c.json({error: 'Mua video ảnh kỷ niệm để dùng tính năng này.'}, 403);
  return row;
}

app.get('/api/orders/:id/slides', async c => {
  const row = await slideOwner(c);
  if (row instanceof Response) return row;
  // Dang dung thi day them 1 buoc (sau khi tra loi) de khong phai cho cron
  c.executionCtx.waitUntil(advanceSlides(c.env, row.id).catch(() => {}));
  return c.json(await slidesView(row, slideSigner(row)));
});

app.post('/api/orders/:id/slides/photos', async c => {
  const row = await slideOwner(c);
  if (row instanceof Response) return row;
  const type = (c.req.header('Content-Type') ?? '').split(';')[0].trim();
  const len = Number(c.req.header('Content-Length') ?? 0);
  if (len > 4 * 1024 * 1024) return c.json({error: 'Ảnh quá lớn.'}, 413);
  try {
    await addPhoto(c.env, row, await c.req.arrayBuffer(), type, Number(c.req.query('w')), Number(c.req.query('h')));
    return c.json(await slidesView((await getRow(c.env, row.id))!, slideSigner(row)));
  } catch (e) {
    return slideFail(c, e);
  }
});

app.put('/api/orders/:id/slides', async c => {
  const row = await slideOwner(c);
  if (row instanceof Response) return row;
  try {
    await updateCfg(c.env, row, (await c.req.json().catch(() => ({}))) as Record<string, unknown>);
    return c.json(await slidesView((await getRow(c.env, row.id))!, slideSigner(row)));
  } catch (e) {
    return slideFail(c, e);
  }
});

app.post('/api/orders/:id/slides/render', async c => {
  const row = await slideOwner(c);
  if (row instanceof Response) return row;
  const b = (await c.req.json().catch(() => ({}))) as {ratio?: string; dur?: number; from?: string};
  const ratio = b.ratio === '9:16' || b.ratio === '16:9' ? b.ratio : null;
  const from = b.from === '9:16' || b.from === '16:9' ? b.from : undefined;
  if (!ratio) return c.json({error: 'Khung hình không hợp lệ.'}, 400);
  try {
    await startRender(c.env, row, ratio, Number(b.dur), from);
    c.executionCtx.waitUntil(advanceSlides(c.env, row.id).catch(() => {}));
    return c.json(await slidesView((await getRow(c.env, row.id))!, slideSigner(row)));
  } catch (e) {
    return slideFail(c, e);
  }
});

app.get('/api/slides/:id/photo/:pid', async c => {
  const {id, pid} = c.req.param();
  const row = await getRow(c.env, id);
  if (!row || !await verifyMediaSig(row, `slide/${id}/${pid}`, Number(c.req.query('expires')), c.req.query('sig') ?? '')) return c.json({error: 'MEDIA_ACCESS_DENIED'}, 403);
  return (await photoResponse(c.env, id, pid)) ?? c.notFound();
});

/** MP4: chu bai (link co chu ky) hoac nguoi nhan qua link chia se (khi chu bai bat hien tren trang nghe). `dl=1` tai ve. */
app.get('/api/slides/:id/video/:ratio', async c => {
  const {id} = c.req.param();
  const ratio = ratioParam(c.req.param('ratio'));
  const row = await getRow(c.env, id);
  if (!row || !ratio || !(await hasEntitlement(c.env.DB, id, 'slideshow'))) return c.json({error: 'MEDIA_ACCESS_DENIED'}, 403);
  const share = c.req.query('share');
  const shareRow = share ? await getByShareCode(c.env, share) : null;
  const shareOk = !!shareRow && shareRow.id === id && sharedRatio(shareRow) === ratio;
  if (!shareOk && !await verifyMediaSig(row, `slidemp4/${id}/${ratio}`, Number(c.req.query('expires')), c.req.query('sig') ?? '')) return c.json({error: 'MEDIA_ACCESS_DENIED'}, 403);
  return (await videoResponse(c.env, row, ratio, c.req.header('Range'), c.req.query('dl') === '1')) ?? c.notFound();
});

// ── Album ──
async function albumForm(form: FormData) {
  const input = parseAlbumInput(JSON.parse(String(form.get('album') ?? '{}')));
  const f = form.get('cover');
  let cover: {bytes: ArrayBuffer; type: string} | null = null;
  if (f instanceof File && f.size) {
    if (!COVER_TYPES.has(f.type)) throw new Error('Ảnh bìa phải là JPG, PNG hoặc WEBP.');
    if (f.size > MAX_COVER_BYTES) throw new Error('Ảnh bìa tối đa 6MB.');
    cover = {bytes: await f.arrayBuffer(), type: f.type};
  }
  return {input, cover};
}

app.post('/api/albums', async c => {
  {
    const no = await denied(c);
    if (no) return c.json({error: no}, 403);
  }
  try {
    const {input, cover} = await albumForm(await c.req.formData());
    return c.json(await createAlbum(c.env, input, cover));
  } catch (e) {
    return c.json({error: e instanceof Error ? e.message : String(e)}, 400);
  }
});

app.put('/api/albums/:code', async c => {
  try {
    const {input, cover} = await albumForm(await c.req.formData());
    await updateAlbum(c.env, c.req.param('code'), c.req.header('X-Album-Token') ?? '', input, cover);
    return c.json({ok: true});
  } catch (e) {
    return c.json({error: e instanceof Error ? e.message : String(e)}, 400);
  }
});

app.get('/api/a/:code', async c => {
  const v = await albumView(c.env, c.req.param('code'));
  if (!v) return c.json({error: 'Không tìm thấy album.'}, 404);
  return c.json({...v, tracks: v.tracks.map(track => ({...track, previewUrl: track.take === 'acoustic' ? null : `/api/media/preview/${track.orderId}/${track.take}`}))});
});

app.post('/api/mv', async c => {
  {
    const no = await denied(c);
    if (no) return c.json({error: no}, 403);
  }
  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({error: 'Dữ liệu không hợp lệ.'}, 400);
  const orderId = String(form.get('orderId') ?? '');
  if (!orderId || !await ownerOk(c, orderId)) return c.json({error: 'Không có quyền dùng đơn này.'}, 403);
  if (!await hasEntitlement(c.env.DB, orderId, 'song')) return c.json({error: 'SONG_NOT_ENTITLED'}, 403);
  const tier = String(form.get('tier'));
  const ratio = String(form.get('ratio')) as MvRatio;
  if (!isMvTier(tier)) return c.json({error: 'Mức MV không hợp lệ.'}, 400);
  if (ratio !== '9:16' && ratio !== '16:9') return c.json({error: 'Khổ video không hợp lệ.'}, 400);
  const photos: {bytes: ArrayBuffer; type: string}[] = [];
  for (const f of form.getAll('photos')) {
    if (typeof f === 'string') continue;
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return c.json({error: 'Ảnh phải là JPG, PNG hoặc WebP.'}, 400);
    if (f.size > MAX_PHOTO_BYTES) return c.json({error: 'Ảnh quá lớn.'}, 400);
    photos.push({bytes: await f.arrayBuffer(), type: f.type});
  }
  try {
    const id = await createMv(c.env, {
      orderId,
      tier,
      ratio,
      take: Number(form.get('take')),
      duration: Number(form.get('duration')),
      photos,
    });
    return c.json({id});
  } catch (e) {
    return c.json({error: e instanceof Error ? e.message : String(e)}, 400);
  }
});

app.get('/api/mv/:id', async c => {
  const id = c.req.param('id');
  const mv = await getMvRow(c.env, id);
  if (!mv || !await ownerOk(c, mv.order_id)) return c.json({error: 'Không có quyền xem MV này.'}, 403);
  await advanceMv(c.env, id);
  const row = await getMvRow(c.env, id);
  if (!row) return c.json({error: 'Không tìm thấy MV.'}, 404);
  const view = toMvView(row);
  const order = await getRow(c.env, row.order_id);
  if (!order) return c.json({error: 'Không tìm thấy đơn.'}, 404);
  const signed = async (path: string | null) => signedMediaUrl(c.env, order, path);
  return c.json({...view, scenes: await Promise.all(view.scenes.map(async scene => ({...scene, imageUrl: await signed(scene.imageUrl), clipUrl: await signed(scene.clipUrl)}))), sheets: await Promise.all((view.sheets ?? []).map(async sheet => ({...sheet, url: await signed(sheet.url) ?? sheet.url})))});
});

// timeline.json theo schema CAM: nguon cho buoc ghep server (Creatomate) sau nay
app.get('/api/mv/:id/timeline', async c => {
  const row = await getMvRow(c.env, c.req.param('id'));
  if (!row || row.mode !== 'story' || !await ownerOk(c, row.order_id)) return c.json({error: 'Không có quyền xem MV này.'}, 403);
  const order = await getRow(c.env, row.order_id);
  if (!order) return c.json({error: 'Không tìm thấy đơn.'}, 404);
  const timeline = storyTimeline(row, new URL(c.req.url).origin);
  const signedUrl = async (url: string) => {
    const path = new URL(url).pathname;
    return await signedMediaUrl(c.env, order, path) ?? url;
  };
  return c.json({...timeline, music: {...timeline.music, source_url: await signedUrl(timeline.music.source_url)}, shots: await Promise.all(timeline.shots.map(async shot => ({...shot, source: shot.source.startsWith('http') ? await signedUrl(shot.source) : shot.source})))});
});

// Duyet storyboard (MV ke chuyen): tu day moi quay clip, ton tien that nen can ma truy cap
app.post('/api/mv/:id/approve', async c => {
  {
    const no = await denied(c);
    if (no) return c.json({error: no}, 403);
  }
  const id = c.req.param('id');
  const mv = await getMvRow(c.env, id);
  if (!mv || !await ownerOk(c, mv.order_id)) return c.json({error: 'Không có quyền duyệt MV này.'}, 403);
  if (!await hasEntitlement(c.env.DB, mv.order_id, 'song')) return c.json({error: 'SONG_NOT_ENTITLED'}, 403);
  if (!(await approveMv(c.env, id))) return c.json({error: 'MV này không ở bước chờ duyệt.'}, 409);
  const row = await getMvRow(c.env, id);
  const order = await getRow(c.env, mv.order_id);
  if (!row || !order) return c.json({error: 'Không tìm thấy MV.'}, 404);
  const view = toMvView(row);
  const signed = async (path: string | null) => signedMediaUrl(c.env, order, path);
  return c.json({...view, scenes: await Promise.all(view.scenes.map(async scene => ({...scene, imageUrl: await signed(scene.imageUrl), clipUrl: await signed(scene.clipUrl)}))), sheets: await Promise.all((view.sheets ?? []).map(async sheet => ({...sheet, url: await signed(sheet.url) ?? sheet.url})))});
});

const MEDIA_KINDS = new Set(['audio', 'cover', 'mvimg', 'mvclip', 'albumcover', 'preview', 'download']);

// ── Khieu nai (/khieu-nai) ──
app.post('/api/claims', async c => {
  if (!(await turnstileOk(c.env, c.req.header(TURNSTILE_HEADER), c.req.header('CF-Connecting-IP')))) return c.json({error: TURNSTILE_FAIL}, 403);
  if (Number(c.req.header('Content-Length') ?? 0) > 17 * 1024 * 1024) return c.json({error: 'Ảnh quá lớn, mỗi ảnh tối đa 5 MB.'}, 413);
  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({error: 'Dữ liệu gửi lên chưa đúng.'}, 400);
  const u = await me(c);
  try {
    let raw: unknown = null;
    try {
      raw = JSON.parse(String(form.get('data') ?? ''));
    } catch {
      throw new ClaimError('Dữ liệu gửi lên chưa đúng.');
    }
    const input = cleanClaim(raw, u?.email ?? null);
    const files = await Promise.all(
      form.getAll('files').flatMap(f => (typeof f === 'string' ? [] : [f])).map(async f => ({name: f.name || 'anh', type: f.type, data: await f.arrayBuffer()})),
    );
    checkFiles(files);
    const meta = {userEmail: u?.email ?? null, ip: c.req.header('CF-Connecting-IP') ?? null, ua: c.req.header('User-Agent') ?? null, origin: new URL(c.req.url).origin};
    const saved = await createClaim(c.env, input, files, meta);
    c.executionCtx.waitUntil(sendClaimMails(c.env, input, saved, meta));
    return c.json({id: saved.id, email: input.email});
  } catch (e) {
    if (e instanceof ClaimError) return c.json({error: e.message}, e.status);
    console.error('claim', e);
    return c.json({error: 'Chưa gửi được khiếu nại. Thử lại sau ít phút hoặc gửi email tới support@solsong.ai.'}, 500);
  }
});

/** Anh dinh kem khieu nai, mo tu link trong email noi bo (khoa rieng tung khieu nai, co han). */
app.get('/api/claims/:id/files/:n', async c => {
  const id = c.req.param('id');
  const n = Number(c.req.param('n'));
  const row = await c.env.DB.prepare('SELECT file_token, created_at FROM claims WHERE id = ?').bind(id).first<{file_token: string; created_at: number}>();
  if (!row || !Number.isInteger(n) || n < 0 || n > 2 || c.req.query('k') !== row.file_token || Date.now() - row.created_at > CLAIM_FILE_TTL_MS) {
    return c.json({error: 'Không tìm thấy.'}, 404);
  }
  const {value, metadata} = await c.env.BLOBS.getWithMetadata<{type?: string}>(`claim/${id}/${n}`, 'arrayBuffer');
  if (!value) return c.json({error: 'Không tìm thấy.'}, 404);
  return new Response(value, {headers: {'Content-Type': metadata?.type ?? 'application/octet-stream', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'}});
});

app.get('/api/media/:kind/:id/:n', async c => {
  const {kind, id, n} = c.req.param();
  if (!MEDIA_KINDS.has(kind)) return c.notFound();
  if (kind === 'preview' || kind === 'download') {
    const row = await getRow(c.env, id);
    if (!row || row.stage !== 'ready') return c.json({error: 'MEDIA_ACCESS_DENIED'}, 403);
    if (kind === 'preview') {
      // Nghe thu 40 giay mien phi (link co chu ky cua chu don). Ban day du van can thanh toan.
      const key = `preview/${id}/${n}`;
      if (!/^\d+$/.test(n) || !await verifyMediaSig(row, key, Number(c.req.query('expires')), c.req.query('sig') ?? '')) return c.json({error: 'MEDIA_ACCESS_DENIED'}, 403);
      let {value, metadata} = await c.env.BLOBS.getWithMetadata<{contentType?: string; from?: number; start?: number; total?: number}>(key, 'arrayBuffer');
      // Bai cu chua co doan cat, doan cat tu dau bai, hoac chua ghi vi tri: cat lai tu 1/4 bai va luu
      if (!value || metadata?.from !== PREVIEW_FROM || metadata.start == null || metadata.total == null) {
        const full = await c.env.BLOBS.get(`audio/${id}/${n}`, 'arrayBuffer');
        if (!full) return c.notFound();
        try {
          const p = cutPreview(new Uint8Array(full), 40, PREVIEW_FROM);
          value = p.bytes.slice().buffer;
          metadata = {contentType: 'audio/mpeg', from: PREVIEW_FROM, start: p.start, total: p.total};
        } catch {
          return c.notFound();
        }
        c.executionCtx.waitUntil(c.env.BLOBS.put(key, value, {metadata}));
      }
      // Vi tri doan nghe thu trong bai: album chay loi theo dung doan dang phat
      return new Response(value, {headers: {'Content-Type': metadata.contentType ?? 'audio/mpeg', 'Content-Length': String(value.byteLength), 'Cache-Control': 'private, no-store', 'Accept-Ranges': 'none',
        'X-Preview-Start': metadata.start!.toFixed(3), 'X-Preview-Total': metadata.total!.toFixed(3)}});
    }
    const products = await ownedProducts(c.env.DB, id);
    if (!products.includes('download')) return c.json({error: 'DOWNLOAD_NOT_ENTITLED'}, 403);
    if (!/^(\d+|acoustic)$/.test(n)) return c.notFound();
    const acoustic = n === 'acoustic';
    if (acoustic && !products.includes('acoustic')) return c.json({error: 'DOWNLOAD_NOT_ENTITLED'}, 403);
    const key = `audio/${id}/${n}`;
    if (!await verifyMediaSig(row, `download/${id}/${n}`, Number(c.req.query('expires')), c.req.query('sig') ?? '')) return c.json({error: 'MEDIA_ACCESS_DENIED'}, 403);
    const {value, metadata} = await c.env.BLOBS.getWithMetadata<{contentType?: string}>(key, 'arrayBuffer');
    if (!value) return c.notFound();
    return new Response(value, {headers: {'Content-Type': metadata?.contentType ?? 'application/octet-stream', 'Content-Length': String(value.byteLength), 'Cache-Control': 'private, no-store', 'Accept-Ranges': 'none', 'Content-Disposition': 'attachment'}});
  }
  const key = `${kind}/${id}/${n}`;
  if (kind === 'audio') {
    const shareCode = c.req.query('share');
    const shareRow = shareCode ? await getByShareCode(c.env, shareCode) : null;
    const shareAllowed = !!shareRow && shareRow.id === id && sentTake(shareRow) === n;
    const ownerRow = await getRow(c.env, id);
    const ownerAllowed = !!ownerRow && (await ownedProducts(c.env.DB, id)).includes('song') && await verifyMediaSig(ownerRow, key, Number(c.req.query('expires')), c.req.query('sig') ?? '');
    if (!shareAllowed && !ownerAllowed) return c.json({error: 'MEDIA_ACCESS_DENIED'}, 403);
  } else if (kind === 'cover') {
    const shareCode = c.req.query('share');
    const shareRow = shareCode ? await getByShareCode(c.env, shareCode) : null;
    const shareAllowed = !!shareRow && shareRow.id === id && sentTake(shareRow) === n;
    const ownerRow = await getRow(c.env, id);
    const ownerAllowed = !!ownerRow && await verifyMediaSig(ownerRow, key, Number(c.req.query('expires')), c.req.query('sig') ?? '');
    if (!shareAllowed && !ownerAllowed) return c.json({error: 'MEDIA_ACCESS_DENIED'}, 403);
  } else if (kind === 'albumcover') {
    const album = await albumView(c.env, id);
    if (!album?.coverUrl) return c.json({error: 'MEDIA_ACCESS_DENIED'}, 403);
  } else if (kind === 'mvimg' || kind === 'mvclip') {
    const mv = await getMvRow(c.env, id);
    const order = mv ? await getRow(c.env, mv.order_id) : null;
    if (!mv || !order || !(await verifyMediaSig(order, key, Number(c.req.query('expires')), c.req.query('sig') ?? ''))) return c.json({error: 'MEDIA_ACCESS_DENIED'}, 403);
  } else {
    return c.notFound();
  }
  const {value, metadata} = await c.env.BLOBS.getWithMetadata<{contentType?: string}>(key, 'arrayBuffer');
  if (!value) return c.notFound();
  const type = metadata?.contentType ?? 'application/octet-stream';
  const size = value.byteLength;
  const headers: Record<string, string> = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
  };
  // Ho tro Range de trinh duyet tua nhac (nghe thu bat dau giua bai)
  const range = c.req.header('Range')?.match(/bytes=(\d*)-(\d*)/);
  if (range && (kind === 'audio' || kind === 'mvclip')) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) return new Response(null, {status: 416, headers: {'Content-Range': `bytes */${size}`}});
    return new Response(value.slice(start, end + 1), {
      status: 206,
      headers: {...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1)},
    });
  }
  return new Response(value, {headers: {...headers, 'Content-Length': String(size)}});
});

app.all('/api/*', c => c.json({error: 'Không có API này.'}, 404));

/**
 * Trang bao cao noi bo (vd nghe thu so sanh style nhac): file nam trong KV `report/<slug>/...`, khong nam trong repo.
 * Slug dai, ngau nhien, la "chia khoa": ai co link moi xem duoc. Khong cho may tim kiem lap chi muc.
 * Tai len: `wrangler kv key put --binding BLOBS --remote report/<slug>/<file> --path <file> --metadata '{"contentType":"..."}'`.
 */
const REPORT_TYPES: Record<string, string> = {html: 'text/html; charset=utf-8', mp3: 'audio/mpeg', css: 'text/css', js: 'text/javascript', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp'};
app.get('/bao-cao/:slug/*', async c => {
  const slug = c.req.param('slug');
  // Link khong co dau / cuoi: chuyen ve thu muc de duong dan tuong doi (audio/...) dung
  if (c.req.path === `/bao-cao/${slug}`) return c.redirect(`/bao-cao/${slug}/`, 301);
  const rest = decodeURIComponent(c.req.path.slice(`/bao-cao/${slug}/`.length)) || 'index.html';
  if (!/^[a-z0-9-]{16,64}$/.test(slug) || !/^[\w.-]+(\/[\w.-]+)*$/.test(rest) || rest.includes('..')) return c.notFound();
  const {value, metadata} = await c.env.BLOBS.getWithMetadata<{contentType?: string}>(`report/${slug}/${rest}`, 'arrayBuffer');
  if (!value) return c.notFound();
  const size = value.byteLength;
  const headers: Record<string, string> = {
    'Content-Type': metadata?.contentType ?? REPORT_TYPES[rest.split('.').pop() ?? ''] ?? 'application/octet-stream',
    'Cache-Control': 'private, max-age=300',
    'X-Robots-Tag': 'noindex, nofollow',
    'Accept-Ranges': 'bytes',
  };
  // Tua nhac can Range
  const range = c.req.header('Range')?.match(/bytes=(\d*)-(\d*)/);
  if (range) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) return new Response(null, {status: 416, headers: {'Content-Range': `bytes */${size}`}});
    return new Response(value.slice(start, end + 1), {status: 206, headers: {...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1)}});
  }
  return new Response(value, {headers: {...headers, 'Content-Length': String(size)}});
});

// Share links: index.html with og: tags (cover, title) so Zalo/Messenger show a preview
app.get('/:kind{s|a}/:code{[A-Za-z0-9]{4,16}}', c => sharePage(c.env, c.req.raw, c.req.param('kind') as 's' | 'a', c.req.param('code')));
app.get('/:kind{s|a}/:code{[A-Za-z0-9]{4,16}}/', c => sharePage(c.env, c.req.raw, c.req.param('kind') as 's' | 'a', c.req.param('code')));
app.notFound(c => (c.req.path.startsWith('/api/') ? c.text('404 Not Found', 404) : c.env.ASSETS.fetch(c.req.raw)));

export default {
  fetch: app.fetch,
  scheduled: (e: ScheduledController, env: Env, ctx: ExecutionContext) => {
    const tenth = new Date(e.scheduledTime).getUTCMinutes() % 10 === 0;
    ctx.waitUntil(Promise.all([sweep(env), sweepMv(env), sweepSync(env, (id, take) => orderLines(env, id, take)), sweepBeat(env), sweepSlides(env), tenth ? sweepPrivacy(env) : null]));
  },
} satisfies ExportedHandler<Env>;
