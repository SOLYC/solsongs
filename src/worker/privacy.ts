// Du lieu ca nhan (ref/GDPR.md muc 1-5; mockup mockups/du-lieu-ca-nhan.html):
// xem/sua ho so + nhat ky, lich su dong y, doi email bang ma gui toi email moi, tai ban sao (zip), xoa tai khoan (30 ngay an han),
// tu xoa tai khoan khong hoat dong 12 thang (nhac truoc 30 va 7 ngay). Thao tac quan trong xac nhan bang ma 6 so qua email.
import {AuthError, codeMailError, type ReqMeta, type User, getUser, isEmail, normEmail, randomCode, randomToken, sha256} from './auth';
import {sendGmailSmtp} from './gmailSmtp';
import {appOrigin, type Env, type OrderRow} from './pipeline';
import {ownedProducts} from './paymentRepository';
import {type ZipEntry, zipStream} from './zipWrite';
import {
  DAY_MS,
  DELETE_GRACE_DAYS,
  EXPORT_TTL_HOURS,
  INACTIVE_DAYS,
  INACTIVE_WARN_DAYS,
  type PrivacyView,
  cleanPhone,
  isPhone,
} from '../shared/privacy';

const CODE_TTL_MS = 10 * 60_000;
const RESEND_MS = 30_000;
const MAX_TRIES = 5;
export type Purpose = 'email' | 'export' | 'delete';
const PURPOSE_LABEL: Record<Purpose, string> = {email: 'đổi email đăng nhập', export: 'tải bản sao dữ liệu', delete: 'xoá tài khoản'};

const fmtDate = (ms: number) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('/');
const fmtTime = (ms: number) => {
  const d = new Date(ms + 7 * 3600_000).toISOString();
  return `${d.slice(11, 16)} ngày ${fmtDate(ms)}`;
};

async function log(env: Env, email: string, action: string, oldValue: string | null, newValue: string | null, meta: ReqMeta = {}) {
  await env.DB.prepare('INSERT INTO profile_log (id, email, action, old_value, new_value, at, ip) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), email, action, oldValue, newValue, Date.now(), meta.ip ?? null)
    .run();
}

function device(ua: string | null) {
  if (!ua) return '';
  const os = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  const br = /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return [br, os].filter(Boolean).join(' · ');
}

/** IP rut gon cho khach xem (giu 2 phan dau). */
const maskIp = (ip: string | null) => (ip ? ip.replace(/^(\d+\.\d+)\.\d+\.\d+$/, '$1.x.x').replace(/^([0-9a-f]+:[0-9a-f]+):.*$/i, '$1:…') : '');

export async function privacyView(env: Env, user: User): Promise<PrivacyView> {
  const email = user.email;
  const u = await env.DB.prepare('SELECT phone, created_at, last_login_at, terms_version, terms_at, delete_at FROM users WHERE email = ?')
    .bind(email)
    .first<{phone: string | null; created_at: number; last_login_at: number | null; terms_version: string | null; terms_at: number | null; delete_at: number | null}>();
  const [consents, logs, exp, counts] = await Promise.all([
    env.DB.prepare('SELECT item, granted, version, at, ip, user_agent FROM consents WHERE email = ? ORDER BY at DESC LIMIT 50')
      .bind(email)
      .all<{item: string; granted: number; version: string; at: number; ip: string | null; user_agent: string | null}>(),
    env.DB.prepare('SELECT action, old_value, new_value, at FROM profile_log WHERE email = ? ORDER BY at DESC LIMIT 50')
      .bind(email)
      .all<{action: string; old_value: string | null; new_value: string | null; at: number}>(),
    env.DB.prepare('SELECT id, created_at, expires_at FROM data_exports WHERE email = ? ORDER BY created_at DESC LIMIT 1')
      .bind(email)
      .first<{id: string; created_at: number; expires_at: number}>(),
    env.DB.prepare('SELECT SUM(CASE WHEN unlocked_at IS NOT NULL THEN 1 ELSE 0 END) AS songs, SUM(CASE WHEN unlocked_at IS NULL THEN 1 ELSE 0 END) AS drafts FROM orders WHERE owner_email = ? AND stage != \'deleted\'')
      .bind(email)
      .first<{songs: number | null; drafts: number | null}>(),
  ]);
  return {
    email,
    name: user.name,
    phone: u?.phone ?? null,
    createdAt: u?.created_at ?? user.createdAt,
    lastLoginAt: u?.last_login_at ?? null,
    termsVersion: u?.terms_version ?? null,
    termsAt: u?.terms_at ?? null,
    deleteAt: u?.delete_at ?? null,
    consents: consents.results.map(r => ({
      item: r.item,
      granted: !!r.granted,
      version: r.version,
      at: r.at,
      device: [device(r.user_agent), r.ip ? `IP ${maskIp(r.ip)}` : ''].filter(Boolean).join(' · '),
    })),
    log: logs.results.map(r => ({action: r.action, oldValue: r.old_value, newValue: r.new_value, at: r.at})),
    // Link tai chi hien ngay sau khi tao (token khong luu dang ro); trang hien han dung
    lastExport: exp ? {id: exp.id, createdAt: exp.created_at, expiresAt: exp.expires_at, url: null} : null,
    counts: {songs: counts?.songs ?? 0, drafts: counts?.drafts ?? 0},
  };
}

// ── Ho so ──
export async function setPhone(env: Env, user: User, raw: unknown, meta: ReqMeta) {
  const phone = cleanPhone(raw);
  if (phone && !isPhone(phone)) throw new AuthError('Số Zalo chưa đúng (ví dụ 0912345678).');
  const old = (await getUser(env, user.email))?.phone ?? null;
  if ((old ?? '') === phone) return;
  await env.DB.prepare('UPDATE users SET phone = ? WHERE email = ?').bind(phone || null, user.email).run();
  await log(env, user.email, 'phone', old, phone || null, meta);
}

// ── Ma xac nhan ──
/** Gui ma cho mot thao tac. Doi email: ma gui toi email moi. `devCode` chi khi DEV_LOGIN_CODES=1. */
export async function sendActionCode(env: Env, user: User, purpose: Purpose, rawTarget?: unknown): Promise<{to: string; devCode?: string}> {
  let target: string | null = null;
  if (purpose === 'email') {
    target = normEmail(rawTarget);
    if (!isEmail(target)) throw new AuthError('Email mới chưa đúng định dạng.');
    if (target === user.email) throw new AuthError('Đây đang là email của bạn.');
    if (await getUser(env, target)) throw new AuthError('Email này đã có tài khoản Solsong khác.');
  }
  if (purpose === 'export') {
    const recent = await env.DB.prepare('SELECT created_at FROM data_exports WHERE email = ? AND created_at > ? LIMIT 1')
      .bind(user.email, Date.now() - DAY_MS)
      .first();
    if (recent) throw new AuthError('Mỗi ngày tạo được 1 bản sao. Dùng link đã gửi qua email, hoặc thử lại vào ngày mai.', 429);
  }
  const prev = await env.DB.prepare('SELECT sent_at FROM action_codes WHERE email = ? AND purpose = ?').bind(user.email, purpose).first<{sent_at: number}>();
  const now = Date.now();
  if (prev && now - prev.sent_at < RESEND_MS) throw new AuthError('Vừa gửi mã xong, chờ vài giây rồi gửi lại nhé.', 429);
  const code = randomCode();
  const to = target ?? user.email;
  const dev = env.DEV_LOGIN_CODES === '1';
  if (!dev) {
    const mail = codeEmail(code, PURPOSE_LABEL[purpose]);
    await send(env, to, mail).catch(e => {
      throw codeMailError(e);
    });
  }
  await env.DB.prepare(
    `INSERT INTO action_codes (email, purpose, target, code_hash, sent_at, expires_at, tries) VALUES (?, ?, ?, ?, ?, ?, 0)
     ON CONFLICT(email, purpose) DO UPDATE SET target = excluded.target, code_hash = excluded.code_hash, sent_at = excluded.sent_at, expires_at = excluded.expires_at, tries = 0`,
  )
    .bind(user.email, purpose, target, await sha256(`${user.email}:${purpose}:${code}`), now, now + CODE_TTL_MS)
    .run();
  return dev ? {to, devCode: code} : {to};
}

/** Kiem ma; dung thi xoa ma va tra dia chi dich (doi email). */
async function useCode(env: Env, email: string, purpose: Purpose, raw: unknown): Promise<string | null> {
  const code = String(raw ?? '').replace(/\D/g, '');
  const row = await env.DB.prepare('SELECT target, code_hash, expires_at, tries FROM action_codes WHERE email = ? AND purpose = ?')
    .bind(email, purpose)
    .first<{target: string | null; code_hash: string; expires_at: number; tries: number}>();
  if (!row) throw new AuthError('Hãy bấm gửi mã trước.');
  if (Date.now() > row.expires_at) throw new AuthError('Mã đã hết hạn, hãy gửi lại mã.');
  if (row.tries >= MAX_TRIES) throw new AuthError('Nhập sai quá 5 lần, hãy gửi lại mã mới.');
  if ((await sha256(`${email}:${purpose}:${code}`)) !== row.code_hash) {
    await env.DB.prepare('UPDATE action_codes SET tries = tries + 1 WHERE email = ? AND purpose = ?').bind(email, purpose).run();
    throw new AuthError(row.tries + 1 >= MAX_TRIES ? 'Nhập sai quá 5 lần, hãy gửi lại mã mới.' : 'Mã chưa đúng, kiểm tra lại email nhé.');
  }
  await env.DB.prepare('DELETE FROM action_codes WHERE email = ? AND purpose = ?').bind(email, purpose).run();
  return row.target;
}

// ── Doi email ──
export async function changeEmail(env: Env, user: User, code: unknown, meta: ReqMeta): Promise<string> {
  const to = await useCode(env, user.email, 'email', code);
  if (!to || !isEmail(to)) throw new AuthError('Hãy gửi lại mã.');
  if (await getUser(env, to)) throw new AuthError('Email này đã có tài khoản Solsong khác.');
  const from = user.email;
  const db = env.DB;
  // Mot giao dich: chuyen moi du lieu gan voi email cu sang email moi
  await db.batch([
    db.prepare('UPDATE users SET email = ? WHERE email = ?').bind(to, from),
    db.prepare('UPDATE sessions SET email = ? WHERE email = ?').bind(to, from),
    db.prepare(`UPDATE orders SET owner_email = ?, answers = CASE WHEN json_valid(answers) AND json_extract(answers, '$.email') IS NOT NULL THEN json_set(answers, '$.email', ?) ELSE answers END WHERE owner_email = ?`).bind(to, to, from),
    db.prepare('UPDATE conv_members SET email = ? WHERE email = ?').bind(to, from),
    db.prepare('UPDATE messages SET sender = ? WHERE sender = ?').bind(to, from),
    db.prepare('UPDATE hearts SET email = ? WHERE email = ?').bind(to, from),
    db.prepare('UPDATE listening SET email = ? WHERE email = ?').bind(to, from),
    db.prepare('UPDATE convs SET created_by = ? WHERE created_by = ?').bind(to, from),
    db.prepare('UPDATE claims SET user_email = ? WHERE user_email = ?').bind(to, from),
    db.prepare('UPDATE support_messages SET who = ? WHERE who = ?').bind(to, from),
    db.prepare('UPDATE consents SET email = ? WHERE email = ?').bind(to, from),
    db.prepare('UPDATE profile_log SET email = ? WHERE email = ?').bind(to, from),
    db.prepare('UPDATE data_exports SET email = ? WHERE email = ?').bind(to, from),
    db.prepare('DELETE FROM action_codes WHERE email = ?').bind(from),
    db.prepare('DELETE FROM login_codes WHERE email IN (?, ?)').bind(from, to),
  ]);
  await log(env, to, 'email', from, to, meta);
  // Bao cho email cu (phong khi khong phai chu tai khoan doi)
  await send(env, from, noticeEmail('Email đăng nhập Solsong đã được đổi', `Email đăng nhập tài khoản Solsong của bạn vừa được đổi sang ${to} lúc ${fmtTime(Date.now())}. Nếu không phải bạn thực hiện, hãy trả lời email này.`)).catch(() => {});
  return to;
}

// ── Tai ban sao du lieu ──
export async function createExport(env: Env, user: User, code: unknown, meta: ReqMeta): Promise<{id: string; url: string; expiresAt: number}> {
  await useCode(env, user.email, 'export', code);
  const id = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  const token = randomToken();
  const now = Date.now();
  const expiresAt = now + EXPORT_TTL_HOURS * 3600_000;
  await env.DB.prepare('INSERT INTO data_exports (id, email, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, user.email, await sha256(token), now, expiresAt)
    .run();
  await log(env, user.email, 'export', null, null, meta);
  const url = `/api/privacy/export/${id}?k=${token}`;
  await send(
    env,
    user.email,
    noticeEmail(
      'Bản sao dữ liệu Solsong của bạn đã sẵn sàng',
      `Bản sao gồm hồ sơ, lịch sử đồng ý, bài hát, câu chuyện, giao dịch, tin nhắn và khiếu nại của bạn. Link tải có hiệu lực tới ${fmtTime(expiresAt)}. Đừng chuyển tiếp email này cho người khác. Nếu không phải bạn yêu cầu, hãy trả lời email này.`,
      {label: 'Tải về', href: `${appOrigin(env)}${url}`},
    ),
  ).catch(() => {});
  return {id, url, expiresAt};
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (head: string[], rows: unknown[][]) => '\uFEFF' + [head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : '');
const safeName = (s: string) => s.normalize('NFC').replace(/[\\/:*?"<>|\x00-\x1f]/g, '').trim().slice(0, 60) || 'bai-hat';

/** Mo link tai: tra luong zip hoac null neu link sai/het han. */
export async function exportResponse(env: Env, id: string, token: string): Promise<Response | null> {
  const row = await env.DB.prepare('SELECT email, token_hash, expires_at FROM data_exports WHERE id = ?').bind(id).first<{email: string; token_hash: string; expires_at: number}>();
  if (!row || row.expires_at < Date.now() || (await sha256(token)) !== row.token_hash) return null;
  const user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(row.email).first<Record<string, unknown>>();
  if (!user) return null;
  await env.DB.prepare('UPDATE data_exports SET downloads = downloads + 1 WHERE id = ?').bind(id).run();
  const stamp = fmtDate(Date.now()).replace(/\//g, '-');
  return new Response(zipStream(exportEntries(env, row.email, user)), {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="solsong-du-lieu-${stamp}.zip"`,
      'Cache-Control': 'private, no-store',
    },
  });
}

async function* exportEntries(env: Env, email: string, u: Record<string, unknown>): AsyncGenerator<ZipEntry> {
  const db = env.DB;
  yield {
    name: 'doc-truoc.txt',
    data: `Bản sao dữ liệu cá nhân Solsong của ${email}, tạo lúc ${fmtTime(Date.now())}.\r\n\r\nho-so.json: hồ sơ tài khoản\r\ndong-y.csv: lịch sử đồng ý điều khoản\r\nlich-su-ho-so.csv: lịch sử thay đổi hồ sơ\r\nbai-hat.csv: danh sách bài hát\r\ncau-chuyen/: câu trả lời bảng hỏi và lời bài hát của từng bài\r\nthanh-toan.csv: giao dịch\r\ntro-chuyen.json: tin nhắn bạn đã gửi\r\nho-tro.json: đoạn chat với trợ lý hỗ trợ (30 ngày gần nhất)\r\nkhieu-nai.csv: khiếu nại đã gửi\r\nnhac/: file nhạc các bài đã mua\r\n\r\nHỏi về dữ liệu cá nhân: hello@solyc.net\r\n`,
  };
  yield {
    name: 'ho-so.json',
    data: JSON.stringify(
      {
        email,
        ten_hien_thi: u.name,
        so_zalo: u.phone ?? null,
        tao_tai_khoan: iso(u.created_at as number),
        dang_nhap_gan_nhat: iso(u.last_login_at as number),
        hoat_dong_gan_nhat: iso(u.last_seen_at as number),
        dieu_khoan_phien_ban: u.terms_version ?? null,
        dieu_khoan_dong_y_luc: iso(u.terms_at as number),
        yeu_cau_xoa_luc: iso(u.delete_requested_at as number),
      },
      null,
      2,
    ),
  };
  const cons = await db.prepare('SELECT item, granted, version, at, ip, user_agent FROM consents WHERE email = ? ORDER BY at').bind(email).all<Record<string, unknown>>();
  yield {name: 'dong-y.csv', data: csv(['thoi_gian', 'muc', 'dong_y', 'phien_ban', 'ip', 'thiet_bi'], cons.results.map(r => [iso(r.at as number), r.item, r.granted ? 'có' : 'rút lại', r.version, r.ip, r.user_agent]))};
  const logs = await db.prepare('SELECT action, old_value, new_value, at, ip FROM profile_log WHERE email = ? ORDER BY at').bind(email).all<Record<string, unknown>>();
  yield {name: 'lich-su-ho-so.csv', data: csv(['thoi_gian', 'thao_tac', 'gia_tri_cu', 'gia_tri_moi', 'ip'], logs.results.map(r => [iso(r.at as number), r.action, r.old_value, r.new_value, r.ip]))};

  const orders = (await db.prepare("SELECT * FROM orders WHERE owner_email = ? AND stage != 'deleted' ORDER BY created_at").bind(email).all<OrderRow>()).results;
  yield {
    name: 'bai-hat.csv',
    data: csv(
      ['ma_bai', 'tao_luc', 'ten_bai', 'nguoi_nhan', 'trang_thai', 'da_mua_luc', 'link_nghe'],
      orders.map(o => {
        let recipient = '';
        try {
          recipient = (JSON.parse(o.brief) as {name?: string}).name ?? '';
        } catch {}
        return [o.id, iso(o.created_at), o.title ?? '', recipient, o.stage, iso(o.unlocked_at), o.share_code ? `${appOrigin(env)}/s/${o.share_code}` : ''];
      }),
    ),
  };
  for (const o of orders) {
    let answers: unknown = null;
    let lyrics: unknown = null;
    try {
      answers = JSON.parse(o.answers);
    } catch {}
    try {
      lyrics = o.lyrics ? JSON.parse(o.lyrics) : null;
    } catch {}
    yield {name: `cau-chuyen/${o.id}.json`, data: JSON.stringify({ma_bai: o.id, ten_bai: o.title, tao_luc: iso(o.created_at), bang_hoi: answers, loi_bai_hat: lyrics}, null, 2)};
  }

  const ids = orders.map(o => o.id);
  const pays = ids.length
    ? (
        await db
          .prepare(
            `SELECT p.payment_id, p.order_id, p.amount_vnd, p.status, p.created_at, p.paid_at, (SELECT group_concat(title_snapshot, ' + ') FROM payment_items_all i WHERE i.payment_id = p.payment_id) AS items
             FROM payment_attempts p WHERE p.order_id IN (${ids.map(() => '?').join(',')}) ORDER BY p.created_at`,
          )
          .bind(...ids)
          .all<Record<string, unknown>>()
      ).results
    : [];
  yield {name: 'thanh-toan.csv', data: csv(['ma_giao_dich', 'ma_bai', 'noi_dung', 'so_tien_vnd', 'trang_thai', 'tao_luc', 'thanh_toan_luc'], pays.map(p => [p.payment_id, p.order_id, p.items, p.amount_vnd, p.status, iso(p.created_at as number), iso(p.paid_at as number)]))};

  const msgs = await db.prepare('SELECT conv_id, type, text, order_id, created_at FROM messages WHERE sender = ? ORDER BY created_at').bind(email).all<Record<string, unknown>>();
  yield {
    name: 'tro-chuyen.json',
    data: JSON.stringify(
      msgs.results.map(m => ({cuoc_tro_chuyen: m.conv_id, loai: m.type, noi_dung: m.text, bai_hat: m.order_id, gui_luc: iso(m.created_at as number)})),
      null,
      2,
    ),
  };
  const help = await db.prepare('SELECT role, text, created_at FROM support_messages WHERE who = ? ORDER BY created_at').bind(email).all<Record<string, unknown>>();
  yield {name: 'ho-tro.json', data: JSON.stringify(help.results.map(m => ({tu: m.role, noi_dung: m.text, luc: iso(m.created_at as number)})), null, 2)};
  const claims = await db
    .prepare('SELECT id, created_at, kind, issue, name, email, phone, order_ref, description, links, work, role, status FROM claims WHERE email = ? OR user_email = ? ORDER BY created_at')
    .bind(email, email)
    .all<Record<string, unknown>>();
  yield {
    name: 'khieu-nai.csv',
    data: csv(
      ['ma', 'gui_luc', 'loai', 'van_de', 'ho_ten', 'email', 'dien_thoai', 'ma_don', 'mo_ta', 'link', 'tac_pham', 'tu_cach', 'trang_thai'],
      claims.results.map(c => [c.id, iso(c.created_at as number), c.kind, c.issue, c.name, c.email, c.phone, c.order_ref, c.description, c.links, c.work, c.role, c.status]),
    ),
  };

  // Nhac: cac bai da mua (moi ban hoan chinh), them ban acoustic neu da mua
  for (const o of orders) {
    if (!o.unlocked_at) continue;
    const products = await ownedProducts(db, o.id);
    if (!products.includes('song')) continue;
    let n = 0;
    try {
      n = o.takes ? (JSON.parse(o.takes) as unknown[]).length : 0;
    } catch {}
    const keys = Array.from({length: n}, (_, i) => String(i));
    if (products.includes('acoustic')) keys.push('acoustic');
    const base = safeName(o.title ?? o.id);
    for (const k of keys) {
      const v = await env.BLOBS.get(`audio/${o.id}/${k}`, 'arrayBuffer');
      if (v) yield {name: `nhac/${base} (${o.id})/${k === 'acoustic' ? 'acoustic' : `ban-${Number(k) + 1}`}.mp3`, data: new Uint8Array(v)};
    }
  }
}

// ── Xoa tai khoan ──
export async function requestDelete(env: Env, user: User, code: unknown, meta: ReqMeta): Promise<number> {
  await useCode(env, user.email, 'delete', code);
  const now = Date.now();
  const at = now + DELETE_GRACE_DAYS * DAY_MS;
  await env.DB.prepare('UPDATE users SET delete_at = ?, delete_requested_at = ? WHERE email = ?').bind(at, now, user.email).run();
  await log(env, user.email, 'delete_request', null, fmtDate(at), meta);
  await send(
    env,
    user.email,
    noticeEmail(
      `Tài khoản sẽ được xoá vào ${fmtDate(at)}`,
      `Chúng tôi đã nhận yêu cầu xoá tài khoản ${user.email} lúc ${fmtTime(now)}. Bài hát và link chia sẻ đã tạm ngừng. Nếu không phải bạn yêu cầu, hoặc bạn đổi ý, hãy đăng nhập và bấm "Huỷ xoá" trong ${DELETE_GRACE_DAYS} ngày. Giao dịch thanh toán được giữ ở dạng ẩn danh theo quy định kế toán.`,
      {label: 'Huỷ xoá tài khoản', href: `${appOrigin(env)}/?account=privacy`},
    ),
  ).catch(() => {});
  return at;
}

export async function cancelDelete(env: Env, user: User, meta: ReqMeta) {
  await env.DB.prepare('UPDATE users SET delete_at = NULL, delete_requested_at = NULL, inactive_warn = 0, last_seen_at = ? WHERE email = ?').bind(Date.now(), user.email).run();
  await log(env, user.email, 'delete_cancel', null, null, meta);
}

/** Cac tien to KV gan voi mot don (file nhac, anh, video, moc loi...). */
export const ORDER_PREFIXES = ['audio', 'cover', 'preview', 'download', 'beat', 'beatpart', 'timing', 'sync', 'voicejob', 'slide', 'slidemp4', 'singphoto', 'singsheet', 'singclip', 'singmp4'];

/** keep: tep nao tra true thi de lai. */
export async function deletePrefix(env: Env, prefix: string, keep?: (name: string) => boolean) {
  let cursor: string | undefined;
  do {
    const r = await env.BLOBS.list({prefix, cursor});
    await Promise.all(r.keys.filter(k => !keep?.(k.name)).map(k => env.BLOBS.delete(k.name)));
    cursor = r.list_complete ? undefined : r.cursor;
  } while (cursor);
}

/** Xoa han noi dung cac don: tep, MV, album, tin nhan, thung rac. keepRows: giu dong trong ca khi don khong co giao dich. */
export async function eraseOrders(env: Env, orders: {id: string; answers: string}[], keepRows = false) {
  const db = env.DB;
  for (const o of orders) {
    for (const p of ORDER_PREFIXES) await deletePrefix(env, `${p}/${o.id}/`);
    try {
      const sample = (JSON.parse(o.answers) as {myVoice?: {sample?: string}}).myVoice?.sample;
      if (sample) await env.BLOBS.delete(`vsample/${sample}`);
    } catch {}
    const mvs = (await db.prepare('SELECT id FROM mvs WHERE order_id = ?').bind(o.id).all<{id: string}>()).results;
    for (const m of mvs) for (const p of ['mvimg', 'mvclip', 'mvphoto']) await deletePrefix(env, `${p}/${m.id}/`);
    await db.prepare('DELETE FROM mvs WHERE order_id = ?').bind(o.id).run();
    // Album chung: bo bai khoi album; album rong thi xoa
    const albums = (await db.prepare('SELECT code, order_ids FROM albums WHERE order_ids LIKE ?').bind(`%"${o.id}"%`).all<{code: string; order_ids: string}>()).results;
    for (const a of albums) {
      const rest = (JSON.parse(a.order_ids) as string[]).filter(x => x !== o.id);
      if (rest.length) await db.prepare('UPDATE albums SET order_ids = ?, updated_at = ? WHERE code = ?').bind(JSON.stringify(rest), Date.now(), a.code).run();
      else {
        await deletePrefix(env, `albumcover/${a.code}/`);
        await db.prepare('DELETE FROM albums WHERE code = ?').bind(a.code).run();
      }
    }
    await db.prepare('DELETE FROM messages WHERE type = ? AND order_id = ?').bind('song', o.id).run();
  }
  if (orders.length) {
    const ids = orders.map(o => o.id);
    const marks = ids.map(() => '?').join(',');
    // Don co giao dich: giu dong (khoa ngoai cua so cai thanh toan) nhung xoa noi dung; don khong giao dich: xoa han
    await db
      .prepare(
        `UPDATE orders SET stage = 'deleted', owner_email = NULL, owner_token = NULL, share_code = NULL, answers = '{}', brief = '{}', lyrics = NULL, critic = NULL, feedback = NULL,
         title = NULL, tags = NULL, takes = NULL, acoustic = NULL, pick = NULL, regens = NULL, slideshow = NULL,
         sing_video = CASE WHEN json_valid(sing_video) AND json_extract(sing_video, '$.cost') > 0 THEN json_object('gen', 0, 'active', json('false'), 'photos', 0, 'submits', 0, 'reshoots', 0, 'onShare', json('false'), 'cost', json_extract(sing_video, '$.cost')) END, error = NULL, rh_task_id = NULL, email_error = NULL, updated_at = ? WHERE id IN (${marks})`,
      )
      .bind(Date.now(), ...ids)
      .run();
    await db.prepare(`UPDATE trash SET data = NULL, purged_at = COALESCE(purged_at, ?) WHERE restored_at IS NULL AND order_id IN (${marks})`).bind(Date.now(), ...ids).run();
    if (!keepRows) await db.prepare(`DELETE FROM orders WHERE id IN (${marks}) AND NOT EXISTS (SELECT 1 FROM payment_attempts p WHERE p.order_id = orders.id)`).bind(...ids).run();
  }
}

/** Xoa han: ho so, cau chuyen, loi, nhac, anh, tin nhan, mau giong. Giao dich giu lai nhung bo noi dung va email (nghia vu ke toan). */
export async function hardDelete(env: Env, email: string, reason: 'request' | 'inactive') {
  const db = env.DB;
  const orders = (await db.prepare('SELECT id, answers FROM orders WHERE owner_email = ?').bind(email).all<{id: string; answers: string}>()).results;
  await eraseOrders(env, orders);
  // Khieu nai: giu ma va noi dung xu ly, bo thong tin lien lac; xoa anh dinh kem
  const claims = (await db.prepare('SELECT id FROM claims WHERE email = ? OR user_email = ?').bind(email, email).all<{id: string}>()).results;
  for (const c of claims) await deletePrefix(env, `claim/${c.id}/`);
  await db.batch([
    db.prepare('UPDATE claim_events SET body = NULL WHERE claim_id IN (SELECT id FROM claims WHERE email = ? OR user_email = ?)').bind(email, email),
    db.prepare("UPDATE claims SET name = '(đã xoá)', email = '', phone = NULL, user_email = NULL, ip = NULL, user_agent = NULL, files = NULL WHERE email = ? OR user_email = ?").bind(email, email),
    db.prepare('DELETE FROM hearts WHERE email = ?').bind(email),
    db.prepare('DELETE FROM hearts WHERE message_id IN (SELECT id FROM messages WHERE sender = ?)').bind(email),
    db.prepare('DELETE FROM messages WHERE sender = ?').bind(email),
    db.prepare('DELETE FROM listening WHERE email = ?').bind(email),
    db.prepare('DELETE FROM support_messages WHERE who = ?').bind(email),
    db.prepare('DELETE FROM support_usage WHERE key = ?').bind(email),
    db.prepare('DELETE FROM conv_members WHERE email = ?').bind(email),
    db.prepare("UPDATE convs SET created_by = '' WHERE created_by = ?").bind(email),
    db.prepare('DELETE FROM sessions WHERE email = ?').bind(email),
    db.prepare('DELETE FROM login_codes WHERE email = ?').bind(email),
    db.prepare('DELETE FROM action_codes WHERE email = ?').bind(email),
    db.prepare('DELETE FROM data_exports WHERE email = ?').bind(email),
    db.prepare('DELETE FROM consents WHERE email = ?').bind(email),
    db.prepare('DELETE FROM profile_log WHERE email = ?').bind(email),
    db.prepare('DELETE FROM users WHERE email = ?').bind(email),
  ]);
  await send(
    env,
    email,
    noticeEmail(
      'Tài khoản Solsong đã được xoá',
      reason === 'inactive'
        ? `Tài khoản ${email} không hoạt động trong ${INACTIVE_DAYS / 30 | 0} tháng nên đã được xoá theo Chính sách bảo mật, cùng bài hát, câu chuyện và tin nhắn. Giao dịch thanh toán được giữ ở dạng ẩn danh theo quy định kế toán. Cảm ơn bạn đã dùng Solsong.`
        : `Tài khoản ${email} đã được xoá theo yêu cầu của bạn, cùng bài hát, câu chuyện và tin nhắn. Giao dịch thanh toán được giữ ở dạng ẩn danh theo quy định kế toán. Cảm ơn bạn đã dùng Solsong.`,
    ),
  ).catch(() => {});
}

/** Cron (moi 10 phut): xoa tai khoan het an han, nhac va xoa tai khoan khong hoat dong, don ma/link het han. */
export async function sweepPrivacy(env: Env) {
  const db = env.DB;
  const now = Date.now();
  const due = (await db.prepare('SELECT email FROM users WHERE delete_at IS NOT NULL AND delete_at <= ? LIMIT 3').bind(now).all<{email: string}>()).results;
  for (const u of due) await hardDelete(env, u.email, 'request');

  const act = 'MAX(COALESCE(last_seen_at, 0), COALESCE(last_login_at, 0), created_at)';
  const gone = (await db.prepare(`SELECT email FROM users WHERE delete_at IS NULL AND inactive_warn >= 2 AND ${act} < ? LIMIT 3`).bind(now - INACTIVE_DAYS * DAY_MS).all<{email: string}>()).results;
  for (const u of gone) await hardDelete(env, u.email, 'inactive');

  for (const [i, days] of INACTIVE_WARN_DAYS.entries()) {
    const stage = i + 1;
    const rows = (
      await db
        .prepare(`SELECT email, name, ${act} AS act FROM users WHERE delete_at IS NULL AND inactive_warn < ? AND ${act} < ? LIMIT 20`)
        .bind(stage, now - (INACTIVE_DAYS - days) * DAY_MS)
        .all<{email: string; name: string; act: number}>()
    ).results;
    for (const u of rows) {
      // Moc xoa toi thieu `days` ngay ke tu lan nhac nay (tai khoan cu luc moi bat tinh nang khong bi xoa ngay)
      const at = Math.max(u.act + INACTIVE_DAYS * DAY_MS, now + days * DAY_MS);
      // Doi moc hoat dong cho khop ngay xoa da bao trong email
      await db
        .prepare('UPDATE users SET inactive_warn = ?, last_seen_at = MAX(COALESCE(last_seen_at, 0), ?) WHERE email = ?')
        .bind(stage, at - INACTIVE_DAYS * DAY_MS, u.email)
        .run();
      await send(env, u.email, inactiveEmail(appOrigin(env), u.name, at, days)).catch(() => {});
    }
  }
  await db.batch([
    db.prepare('DELETE FROM action_codes WHERE expires_at < ?').bind(now - DAY_MS),
    db.prepare('DELETE FROM data_exports WHERE expires_at < ?').bind(now - 30 * DAY_MS),
  ]);
}

// ── Email ──
type Mail = {subject: string; text: string; html: string};

async function send(env: Env, to: string, m: Mail) {
  if (env.DEV_LOGIN_CODES === '1') return; // local: khong gui email that
  const user = env.SMTP_GMAIL_USER?.trim();
  const password = env.SMTP_GMAIL_APP_PASSWORD;
  if (!user || !password) throw new Error('no smtp');
  await sendGmailSmtp({user, password, recipient: to, fromName: 'Solsong', replyTo: 'hello@solyc.net', ...m});
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]!);

function shell(title: string, body: string, buttons: {label: string; href: string}[] = []) {
  const btns = buttons
    .map((b, i) => `<a href="${esc(b.href)}" style="display:inline-block;margin:4px 6px 4px 0;padding:11px 20px;border-radius:999px;font-weight:700;font-size:14px;text-decoration:none;${i ? 'background:#fff;color:#221a33;border:1.5px solid #e5dccd' : 'background:#d4682a;color:#fff'}">${esc(b.label)}</a>`)
    .join('');
  return `<!doctype html><html lang="vi"><body style="margin:0;background:#f6efe4;font-family:Arial,sans-serif;color:#221a33">
<div style="max-width:480px;margin:0 auto;padding:32px 18px">
<div style="background:#fff;border-radius:20px;padding:26px 24px">
<p style="margin:0 0 6px;font-size:12px;letter-spacing:.18em;font-weight:700;color:#c95a1e">SOLSONG</p>
<h1 style="margin:0 0 12px;font-family:Georgia,serif;font-weight:500;font-size:23px">${esc(title)}</h1>
<p style="margin:0 0 14px;font-size:14.5px;line-height:1.6">${esc(body)}</p>${btns}
<p style="margin:16px 0 0;font-size:12px;color:#8a8199;line-height:1.6">Hỏi về dữ liệu cá nhân: hello@solyc.net<br>CÔNG TY TNHH SOLYC SPACES</p>
</div></div></body></html>`;
}

function noticeEmail(title: string, body: string, button?: {label: string; href: string}): Mail {
  return {subject: title, text: `${title}\n\n${body}${button ? `\n\n${button.label}: ${button.href}` : ''}\n\nHỏi về dữ liệu cá nhân: hello@solyc.net\nCÔNG TY TNHH SOLYC SPACES`, html: shell(title, body, button ? [button] : [])};
}

function codeEmail(code: string, what: string): Mail {
  const subject = `Mã xác nhận Solsong: ${code}`;
  const text = `Mã xác nhận để ${what}: ${code}\n\nMã có hiệu lực trong 10 phút. Nếu không phải bạn yêu cầu, đừng đưa mã cho ai và hãy trả lời email này.\n\nSolsong`;
  const html = `<!doctype html><html lang="vi"><body style="margin:0;background:#f6efe4;font-family:Arial,sans-serif;color:#221a33">
<div style="max-width:460px;margin:0 auto;padding:32px 20px"><div style="background:#fff;border-radius:20px;padding:28px 26px;text-align:center">
<p style="margin:0 0 6px;font-size:12px;letter-spacing:.18em;font-weight:700;color:#c95a1e">SOLSONG</p>
<h1 style="margin:0 0 14px;font-family:Georgia,serif;font-weight:500;font-size:22px">Mã xác nhận để ${esc(what)}</h1>
<p style="margin:0 0 18px;font-size:34px;font-weight:800;letter-spacing:.3em">${code}</p>
<p style="margin:0;font-size:14px;color:#6b6280">Mã có hiệu lực trong 10 phút. Nếu không phải bạn yêu cầu, đừng đưa mã cho ai và hãy trả lời email này.</p>
</div></div></body></html>`;
  return {subject, text, html};
}

function inactiveEmail(ORIGIN: string, name: string, at: number, days: number): Mail {
  const title = days >= 30 ? 'Bạn vẫn muốn giữ những bài hát này chứ?' : `Còn ${days} ngày trước khi tài khoản Solsong bị xoá`;
  const body = `Chào ${name}, đã lâu bạn chưa ghé Solsong. Theo Chính sách bảo mật, tài khoản không hoạt động trong 12 tháng sẽ được xoá vào ${fmtDate(at)}, gồm bài hát và các link chia sẻ. Đăng nhập một lần là giữ được tài khoản, hoặc tải bản sao dữ liệu về trước khi xoá.`;
  const buttons = [
    {label: 'Giữ tài khoản', href: `${ORIGIN}/?account=1`},
    {label: 'Tải dữ liệu', href: `${ORIGIN}/?account=privacy`},
  ];
  return {
    subject: days >= 30 ? `Tài khoản Solsong sẽ bị xoá sau ${days} ngày` : title,
    text: `${title}\n\n${body}\n\nGiữ tài khoản: ${buttons[0].href}\nTải dữ liệu: ${buttons[1].href}\n\nCÔNG TY TNHH SOLYC SPACES`,
    html: shell(title, body, buttons),
  };
}
