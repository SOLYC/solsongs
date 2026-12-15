import {Hono, type Context} from 'hono';
import {deleteCookie, getCookie, setCookie} from 'hono/cookie';
import {addMember, convCount, directWith, findUser, listConvs, postMessage, setListening, thread, toggleHeart} from './chat';
import {AuthError, claimIds, DAILY_ORDER_LIMIT, endSession, ordersToday, REMEMBER_SEC, renameUser, requestCode, SESSION_COOKIE, sessionUser, verifyCode} from './auth';
import type {Answers} from '../shared/catalog';
import {isMvTier, type MvRatio} from '../shared/mv';
import {advanceMv, approveMv, createMv, getMvRow, sweepMv, toMvView} from './mv';
import {albumView, createAlbum, parseAlbumInput, updateAlbum} from './album';
import {
  advance, advanceAcoustic, advanceRegen, buyDownload, buyKaraoke, lyricsOf, startRegen, sentTake, type OrderRow, createOrder, deliverReadyEmail, retryReadyEmail, getByShareCode, getRow, pickTake, shareView, startAcoustic, sweep, toView, unlockOrder, validateAnswers,
  type Env,
} from './pipeline';
import {kickSync, linesOf, songTiming} from './timing';
import {canSync, sweepSync, syncResult} from './lyricSync';
import {advanceBeat, beatResponse, beatView, sweepBeat} from './karaoke';
import {songReadyEmail} from './email';
import {storyTimeline} from './mvStory';
import {sharePage} from './sharePreview';
import {hasSample, SAMPLE_MAX_BYTES, saveSample, svcConfigured} from './myVoice';
import {taggedMp3} from './download';

const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const MAX_COVER_BYTES = 6 * 1024 * 1024;
const COVER_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const passOk = (env: Env, header: string | undefined) => !env.POC_PASSCODE || header?.trim() === env.POC_PASSCODE;
const DENIED = 'Hãy đăng nhập để tiếp tục.';
/** REQUIRE_LOGIN = '0': tam tat bat buoc dang nhap (cho sep test), tao bai bang ma truy cap PoC nhu truoc. */
const loginRequired = (env: Env) => env.REQUIRE_LOGIN !== '0';

type Ctx = Context<{Bindings: Env}>;
const app = new Hono<{Bindings: Env}>();

/** Tai khoan dang dang nhap (cookie phien), null neu chua. */
const me = (c: Ctx) => sessionUser(c.env, getCookie(c, SESSION_COOKIE));

/**
 * Viec ton tien / doi trang thai don: can dang nhap (ma truy cap PoC van dung duoc cho nguoi van hanh).
 * Don da co chu thi chi chu don duoc lam.
 */
async function denied(c: Ctx): Promise<string | null> {
  const pass = c.env.POC_PASSCODE;
  if (pass && c.req.header('X-Passcode')?.trim() === pass) return null;
  const u = await me(c);
  if (!u) return DENIED;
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
  try {
    return c.json(await requestCode(c.env, b.email));
  } catch (e) {
    return authFail(c, e);
  }
});

app.post('/api/auth/verify', async c => {
  const b = (await c.req.json().catch(() => ({}))) as {email?: unknown; code?: unknown; name?: unknown; remember?: unknown; ids?: unknown};
  try {
    const r = await verifyCode(c.env, b);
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
  return u ? c.json({user: u, convs: await convCount(c.env, u.email), requireLogin}) : c.json({user: null, requireLogin});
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

app.get('/api/chat/:conv', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  try {
    return c.json(await thread(c.env, u, c.req.param('conv')));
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
    return c.json(await thread(c.env, u, c.req.param('conv')));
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
    return c.json(await thread(c.env, u, c.req.param('conv')));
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
    return c.json({user: await renameUser(c.env, u.email, b.name)});
  } catch (e) {
    return authFail(c, e);
  }
});

/** Thu vien: moi don cua tai khoan, moi nhat truoc. `ids` = cac bai tao tren trinh duyet nay truoc khi co tai khoan. */
app.post('/api/me/songs', async c => {
  const u = await me(c);
  if (!u) return c.json({error: DENIED}, 401);
  const b = (await c.req.json().catch(() => ({}))) as {ids?: unknown};
  await claimIds(c.env, u.email, b.ids);
  const {results} = await c.env.DB.prepare('SELECT * FROM orders WHERE owner_email = ? ORDER BY created_at DESC LIMIT 100').bind(u.email).all<OrderRow>();
  return c.json({songs: results.map(toView)});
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
  // Tat dang nhap: khach chua dang nhap tao bai bang ma truy cap (khong gioi han theo ngay, don khong co chu)
  if (!u && (loginRequired(c.env) || !c.env.POC_PASSCODE || !passOk(c.env, c.req.header('X-Passcode')))) {
    return c.json({error: loginRequired(c.env) ? DENIED : 'Mã truy cập chưa đúng.'}, 401);
  }
  if (u && DAILY_ORDER_LIMIT > 0 && (await ordersToday(c.env, u.email)) >= DAILY_ORDER_LIMIT) {
    return c.json({error: `Mỗi tài khoản tạo tối đa ${DAILY_ORDER_LIMIT} bài trong 24 giờ. Thử lại sau nhé.`}, 429);
  }
  const a = (await c.req.json().catch(() => null)) as Answers | null;
  if (!a) return c.json({error: 'Dữ liệu không hợp lệ.'}, 400);
  const err = validateAnswers(a);
  if (err) return c.json({error: err}, 400);
  if (a.studio?.mine && !(await hasSample(c.env, a.studio.mine.sample))) return c.json({error: 'Mẫu giọng đã hết hạn, bạn thu lại giúp nhé.'}, 400);
  try {
    const id = await createOrder(c.env, a, u?.email ?? null);
    return c.json({id});
  } catch (e) {
    return c.json({error: e instanceof Error ? e.message : String(e)}, 400);
  }
});

app.get('/api/orders/:id', async c => {
  const id = c.req.param('id');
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
  return c.json(toView(row));
});

/** Gui lai email bai hat (can ma truy cap). */
app.post('/api/orders/:id/email/retry', async c => {
  {
    const no = await denied(c);
    if (no) return c.json({error: no}, 403);
  }
  const id = c.req.param('id');
  try {
    await retryReadyEmail(c.env, id);
    const row = await getRow(c.env, id);
    return row ? c.json(toView(row)) : c.json({error: 'Không tìm thấy đơn.'}, 404);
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
  try {
    await startAcoustic(c.env, id);
  } catch (e) {
    return c.json({error: e instanceof Error ? e.message : String(e)}, 400);
  }
  const row = await getRow(c.env, id);
  return row ? c.json(toView(row)) : c.json({error: 'Không tìm thấy đơn.'}, 404);
});

// Tao lai sau khi thanh toan (2 luot, moi luot 2 ban): goi LLM/Suno that nen can ma truy cap
app.post('/api/orders/:id/regen', async c => {
  {
    const no = await denied(c);
    if (no) return c.json({error: no}, 403);
  }
  const id = c.req.param('id');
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
  return row ? c.json(toView(row)) : c.json({error: 'Không tìm thấy đơn.'}, 404);
});

// ── v1.8: mo khoa (thanh toan gia lap), goi tai ve, link chia se, moc loi ──
app.post('/api/orders/:id/unlock', async c => {
  {
    const no = await denied(c);
    if (no) return c.json({error: no}, 403);
  }
  const id = c.req.param('id');
  const b = (await c.req.json().catch(() => ({}))) as {chosen?: number; download?: boolean; acoustic?: boolean; karaoke?: boolean};
  try {
    await unlockOrder(c.env, id, {chosen: Number(b.chosen) || 0, download: !!b.download, karaoke: !!b.karaoke});
    if (b.acoustic) await startAcoustic(c.env, id);
  } catch (e) {
    return c.json({error: e instanceof Error ? e.message : String(e)}, 400);
  }
  const row = await getRow(c.env, id);
  if (row) c.executionCtx.waitUntil(syncSent(c.env, row));
  return row ? c.json(toView(row)) : c.json({error: 'Không tìm thấy đơn.'}, 404);
});

app.post('/api/orders/:id/pick', async c => {
  {
    const no = await denied(c);
    if (no) return c.json({error: no}, 403);
  }
  const id = c.req.param('id');
  const b = (await c.req.json().catch(() => ({}))) as {take?: unknown};
  try {
    await pickTake(c.env, id, String(b.take ?? ''));
  } catch (e) {
    return c.json({error: e instanceof Error ? e.message : String(e)}, 400);
  }
  const row = await getRow(c.env, id);
  if (row) c.executionCtx.waitUntil(syncSent(c.env, row));
  return row ? c.json(toView(row)) : c.json({error: 'Không tìm thấy đơn.'}, 404);
});

app.post('/api/orders/:id/download', async c => {
  {
    const no = await denied(c);
    if (no) return c.json({error: no}, 403);
  }
  const id = c.req.param('id');
  try {
    await buyDownload(c.env, id);
  } catch (e) {
    return c.json({error: e instanceof Error ? e.message : String(e)}, 400);
  }
  const row = await getRow(c.env, id);
  return row ? c.json(toView(row)) : c.json({error: 'Không tìm thấy đơn.'}, 404);
});

/** Tai MP3 co metadata (ten bai, Sol Songs, anh bia, loi) cua 1 ban: can da mua goi tai ve. */
app.get('/api/orders/:id/mp3/:take', async c => {
  const {id, take} = c.req.param();
  const row = await getRow(c.env, id);
  if (!row?.unlocked_at || !row.dl_paid) return c.json({error: 'Mua gói tải về để tải file này.'}, 403);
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

/** Mua karaoke sau khi da mo khoa (thanh toan gia lap). */
app.post('/api/orders/:id/karaoke', async c => {
  {
    const no = await denied(c);
    if (no) return c.json({error: no}, 403);
  }
  const id = c.req.param('id');
  try {
    await buyKaraoke(c.env, id);
  } catch (e) {
    return c.json({error: e instanceof Error ? e.message : String(e)}, 400);
  }
  const row = await getRow(c.env, id);
  return row ? c.json(toView(row)) : c.json({error: 'Không tìm thấy đơn.'}, 404);
});

/** Moc loi cua 1 ban nhac. `dur` la do dai file nhac trinh duyet do duoc (de uoc luong khi khong co Whisper). */
app.get('/api/orders/:id/timing', async c => {
  const row = await getRow(c.env, c.req.param('id'));
  if (!row?.lyrics || row.stage !== 'ready') return c.json({error: 'Bài hát chưa xong.'}, 404);
  const take = c.req.query('take') ?? '0';
  const dur = Number(c.req.query('dur'));
  if (!/^(\d|acoustic)$/.test(take) || !(dur > 10 && dur < 900)) return c.json({error: 'Tham số không hợp lệ.'}, 400);
  return c.json(await songTiming(c.env, row.id, take, dur, lyricsOf(row, take), p => c.executionCtx.waitUntil(p)));
});

/** Karaoke (mien phi sau khi mo khoa): trang thai nhac nen cua 1 ban; chua co thi bat dau tach. `retry=1` thu lai sau khi loi. */
app.get('/api/orders/:id/karaoke', async c => {
  const row = await getRow(c.env, c.req.param('id'));
  if (!row?.lyrics || row.stage !== 'ready') return c.json({error: 'Bài hát chưa xong.'}, 404);
  if (!row.unlocked_at || !row.karaoke_paid) return c.json({error: 'Mua karaoke để dùng tính năng này.'}, 403);
  const take = c.req.query('take') ?? '0';
  if (!/^(\d|acoustic)$/.test(take)) return c.json({error: 'Tham số không hợp lệ.'}, 400);
  // Moc loi: video va LRC/SRT cho do xong (measured); do khong duoc thi dung uoc luong (estimated)
  const sync = canSync(c.env) ? await syncResult(c.env, row.id, take) : null;
  const timing = !canSync(c.env) ? 'estimated' : !sync || sync.state === 'running' ? 'measuring' : sync.timed ? 'measured' : 'estimated';
  const cur = {...(await beatView(c.env, row.id, take)), timing};
  if (cur.status === 'ready') {
    if (timing === 'measuring') c.executionCtx.waitUntil(kickSync(c.env, row.id, take, lyricsOf(row, take)).catch(() => {}));
    return c.json(cur);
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
  const res = await beatResponse(c.env, id, take, `${(row.title ?? 'Sol Songs').replace(/[\\/:*?"<>|]+/g, ' ').trim()} - beat karaoke.wav`);
  return res ?? c.notFound();
});

/** Email "bai hat da xong" cho khach: {subject, preheader, html, text}. `?format=html` tra thang HTML de xem thu. */
app.get('/api/orders/:id/email', async c => {
  const row = await getRow(c.env, c.req.param('id'));
  if (!row) return c.json({error: 'Không tìm thấy đơn.'}, 404);
  const v = toView(row);
  if (v.status !== 'ready') return c.json({error: 'Bài hát chưa xong.'}, 409);
  const u = new URL(c.req.url);
  // Link trong email luon tro ve ten mien chinh, tru khi chay local
  const origin = /^(localhost|127\.0\.0\.1)$/.test(u.hostname) ? u.origin : 'https://v1.solsong.ai';
  const mail = songReadyEmail(v, origin);
  return c.req.query('format') === 'html' ? c.html(mail.html) : c.json(mail);
});

// Trang nghe cong khai cho nguoi nhan
app.get('/api/s/:code', async c => {
  const row = await getByShareCode(c.env, c.req.param('code'));
  return row ? c.json(shareView(row)) : c.json({error: 'Không tìm thấy bài hát.'}, 404);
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
  return v ? c.json(v) : c.json({error: 'Không tìm thấy album.'}, 404);
});

app.post('/api/mv', async c => {
  {
    const no = await denied(c);
    if (no) return c.json({error: no}, 403);
  }
  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({error: 'Dữ liệu không hợp lệ.'}, 400);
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
      orderId: String(form.get('orderId')),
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
  await advanceMv(c.env, id);
  const row = await getMvRow(c.env, id);
  if (!row) return c.json({error: 'Không tìm thấy MV.'}, 404);
  return c.json(toMvView(row));
});

// timeline.json theo schema CAM: nguon cho buoc ghep server (Creatomate) sau nay
app.get('/api/mv/:id/timeline', async c => {
  const row = await getMvRow(c.env, c.req.param('id'));
  if (!row || row.mode !== 'story') return c.json({error: 'Không tìm thấy MV.'}, 404);
  return c.json(storyTimeline(row, new URL(c.req.url).origin));
});

// Duyet storyboard (MV ke chuyen): tu day moi quay clip, ton tien that nen can ma truy cap
app.post('/api/mv/:id/approve', async c => {
  {
    const no = await denied(c);
    if (no) return c.json({error: no}, 403);
  }
  const id = c.req.param('id');
  if (!(await approveMv(c.env, id))) return c.json({error: 'MV này không ở bước chờ duyệt.'}, 409);
  const row = await getMvRow(c.env, id);
  return row ? c.json(toMvView(row)) : c.json({error: 'Không tìm thấy MV.'}, 404);
});

const MEDIA_KINDS = new Set(['audio', 'cover', 'mvimg', 'mvclip', 'albumcover']);

app.get('/api/media/:kind/:id/:n', async c => {
  const {kind, id, n} = c.req.param();
  if (!MEDIA_KINDS.has(kind)) return c.notFound();
  const {value, metadata} = await c.env.BLOBS.getWithMetadata<{contentType?: string}>(`${kind}/${id}/${n}`, 'arrayBuffer');
  if (!value) return c.notFound();
  const type = metadata?.contentType ?? 'application/octet-stream';
  const size = value.byteLength;
  const headers: Record<string, string> = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=86400',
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

// Share links: index.html with og: tags (cover, title) so Zalo/Messenger show a preview
app.get('/:kind{s|a}/:code{[A-Za-z0-9]{4,16}}', c => sharePage(c.env, c.req.raw, c.req.param('kind') as 's' | 'a', c.req.param('code')));
app.get('/:kind{s|a}/:code{[A-Za-z0-9]{4,16}}/', c => sharePage(c.env, c.req.raw, c.req.param('kind') as 's' | 'a', c.req.param('code')));
app.notFound(c => (c.req.path.startsWith('/api/') ? c.text('404 Not Found', 404) : c.env.ASSETS.fetch(c.req.raw)));

export default {
  fetch: app.fetch,
  scheduled: (_e: ScheduledController, env: Env, ctx: ExecutionContext) => {
    ctx.waitUntil(Promise.all([sweep(env), sweepMv(env), sweepSync(env, (id, take) => orderLines(env, id, take)), sweepBeat(env)]));
  },
} satisfies ExportedHandler<Env>;
