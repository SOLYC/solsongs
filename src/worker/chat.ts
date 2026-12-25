// Tro chuyen giua nguoi dung (thiet ke ref/solsongs-v3.2.html): tim nhau bang email, nhan tin, nhom,
// gui bai hat vao cuoc tro chuyen, tha tim, "dang nghe". Client hoi lai vai giay mot lan (chua co day tin).
import type {ChatConv, ChatMessage, ChatSong, ChatThread, ChatUser} from '../shared/chat';
import {AuthError, isEmail, normEmail, type User} from './auth';
import {toView, type Env, type OrderRow} from './pipeline';

const MAX_TEXT = 1000;
const MAX_PER_MIN = 20;
const MAX_MEMBERS = 20;
const LISTEN_MS = 8000;
const PAGE = 200;

const uid = (p: string) => p + crypto.randomUUID().replace(/-/g, '').slice(0, 14);

type ConvRow = {id: string; is_group: number; updated_at: number; created_by: string};
type MsgRow = {id: string; conv_id: string; sender: string; type: string; text: string | null; order_id: string | null; created_at: number};

async function names(env: Env, emails: string[]): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  const list = [...new Set(emails)];
  if (!list.length) return m;
  const {results} = await env.DB.prepare(`SELECT email, name FROM users WHERE email IN (${list.map(() => '?').join(',')})`)
    .bind(...list)
    .all<{email: string; name: string}>();
  for (const r of results) m.set(r.email, r.name);
  return m;
}

async function isMember(env: Env, convId: string, email: string) {
  return !!(await env.DB.prepare('SELECT 1 FROM conv_members WHERE conv_id = ? AND email = ?').bind(convId, email).first());
}

async function members(env: Env, convIds: string[]): Promise<Map<string, ChatUser[]>> {
  const out = new Map<string, ChatUser[]>();
  if (!convIds.length) return out;
  const {results} = await env.DB.prepare(
    `SELECT cm.conv_id, cm.email, COALESCE(u.name, cm.email) AS name FROM conv_members cm LEFT JOIN users u ON u.email = cm.email
     WHERE cm.conv_id IN (${convIds.map(() => '?').join(',')}) ORDER BY cm.added_at`,
  )
    .bind(...convIds)
    .all<{conv_id: string; email: string; name: string}>();
  for (const r of results) {
    if (!out.has(r.conv_id)) out.set(r.conv_id, []);
    out.get(r.conv_id)!.push({email: r.email, name: r.name});
  }
  return out;
}

/** Danh sach cuoc tro chuyen cua toi, moi nhat truoc, kem tin cuoi va so tin chua doc. */
export async function listConvs(env: Env, me: User): Promise<{convs: ChatConv[]; unread: number}> {
  const {results: rows} = await env.DB.prepare(
    `SELECT c.id, c.is_group, c.updated_at, c.created_by FROM convs c JOIN conv_members m ON m.conv_id = c.id AND m.email = ?
     ORDER BY c.updated_at DESC LIMIT 50`,
  )
    .bind(me.email)
    .all<ConvRow>();
  if (!rows.length) return {convs: [], unread: 0};
  const ids = rows.map(r => r.id);
  const [mem, lasts, unreadRows] = await Promise.all([
    members(env, ids),
    env.DB.batch(ids.map(id => env.DB.prepare('SELECT * FROM messages WHERE conv_id = ? ORDER BY created_at DESC LIMIT 1').bind(id))),
    env.DB.prepare(
      `SELECT msg.conv_id, COUNT(*) AS n FROM messages msg JOIN conv_members cm ON cm.conv_id = msg.conv_id AND cm.email = ?
       WHERE msg.created_at > cm.last_read_at AND msg.sender != ? AND msg.type != 'sys' GROUP BY msg.conv_id`,
    )
      .bind(me.email, me.email)
      .all<{conv_id: string; n: number}>(),
  ]);
  const unread = new Map(unreadRows.results.map(r => [r.conv_id, r.n]));
  const lastRows = lasts.map(r => (r.results as MsgRow[])[0]).filter(Boolean);
  const titles = await songTitles(env, lastRows.filter(m => m.type === 'song').map(m => m.order_id!));
  const convs: ChatConv[] = rows.map((r, i) => {
    const last = (lasts[i].results as MsgRow[])[0];
    const ms = mem.get(r.id) ?? [];
    return {
      id: r.id,
      isGroup: !!r.is_group,
      members: ms,
      updatedAt: r.updated_at,
      unread: unread.get(r.id) ?? 0,
      last: last
        ? {
            type: last.type as ChatMessage['type'],
            from: last.sender,
            fromName: ms.find(u => u.email === last.sender)?.name ?? last.sender,
            text: last.type === 'song' ? (titles.get(last.order_id!) ?? 'Bài hát') : (last.text ?? ''),
            at: last.created_at,
          }
        : null,
    };
  });
  return {convs, unread: convs.reduce((s, c) => s + c.unread, 0)};
}

async function songTitles(env: Env, orderIds: string[]) {
  const m = new Map<string, string>();
  const list = [...new Set(orderIds)];
  if (!list.length) return m;
  const {results} = await env.DB.prepare(`SELECT id, title FROM orders WHERE stage != 'deleted' AND id IN (${list.map(() => '?').join(',')})`)
    .bind(...list)
    .all<{id: string; title: string | null}>();
  for (const r of results) m.set(r.id, r.title ?? 'Bài hát');
  return m;
}

/** The bai hat trong tin nhan: ban gui di (hoac ban 1 khi chua mo khoa, chi nghe thu 40 giay). */
function songOf(row: OrderRow, owner: ChatUser): ChatSong {
  const o = toView(row);
  let audioUrl: string | null = null;
  let coverUrl: string | null = null;
  if (o.status === 'ready' && o.takes.length) {
    if (o.pick === 'acoustic' && o.acoustic?.take) {
      audioUrl = o.acoustic.take.audioUrl;
      coverUrl = o.acoustic.take.coverUrl;
    } else {
      const t = o.takes[Math.min(Number(o.pick ?? o.chosen ?? 0) || 0, o.takes.length - 1)];
      audioUrl = t.audioUrl;
      coverUrl = t.coverUrl;
    }
  }
  const lyrics = (o.lyrics ?? []).map(s => `[${s.name}]\n${s.lines.join('\n')}`).join('\n\n');
  return {
    orderId: o.id,
    title: o.title ?? `Bài hát cho ${o.recipient}`,
    meta: [o.occasion, `Tặng ${o.recipient}`].filter(Boolean).join(' · '),
    owner,
    audioUrl,
    coverUrl,
    full: o.unlocked,
    lyrics,
  };
}

/** Tin nhan cua 1 cuoc tro chuyen (moi nhat o cuoi) va danh dau da doc. */
export async function thread(env: Env, me: User, convId: string): Promise<ChatThread> {
  if (!(await isMember(env, convId, me.email))) throw new AuthError('Bạn không ở trong cuộc trò chuyện này.');
  const c = await env.DB.prepare('SELECT id, is_group, updated_at, created_by FROM convs WHERE id = ?').bind(convId).first<ConvRow>();
  if (!c) throw new AuthError('Không tìm thấy cuộc trò chuyện.');
  const [{results: msgs}, mem, {results: listen}] = await Promise.all([
    env.DB.prepare(`SELECT * FROM (SELECT * FROM messages WHERE conv_id = ? ORDER BY created_at DESC LIMIT ${PAGE}) ORDER BY created_at`)
      .bind(convId)
      .all<MsgRow>(),
    members(env, [convId]),
    env.DB.prepare('SELECT email, title FROM listening WHERE conv_id = ? AND at > ? AND email != ?')
      .bind(convId, Date.now() - LISTEN_MS, me.email)
      .all<{email: string; title: string}>(),
  ]);
  const ms = mem.get(convId) ?? [];
  const ids = msgs.map(m => m.id);
  const hearts = new Map<string, string[]>();
  if (ids.length) {
    const {results} = await env.DB.prepare(`SELECT message_id, email FROM hearts WHERE message_id IN (${ids.map(() => '?').join(',')})`)
      .bind(...ids)
      .all<{message_id: string; email: string}>();
    for (const h of results) hearts.set(h.message_id, [...(hearts.get(h.message_id) ?? []), h.email]);
  }
  const orderIds = [...new Set(msgs.filter(m => m.type === 'song' && m.order_id).map(m => m.order_id!))];
  const songs = new Map<string, ChatSong>();
  if (orderIds.length) {
    const {results} = await env.DB.prepare(`SELECT * FROM orders WHERE stage != 'deleted' AND id IN (${orderIds.map(() => '?').join(',')})`)
      .bind(...orderIds)
      .all<OrderRow>();
    const owners = await names(env, results.map(r => r.owner_email ?? ''));
    for (const r of results) songs.set(r.id, songOf(r, {email: r.owner_email ?? '', name: owners.get(r.owner_email ?? '') ?? 'Solsong'}));
  }
  const last = msgs.length ? msgs[msgs.length - 1].created_at : 0;
  await env.DB.prepare('UPDATE conv_members SET last_read_at = MAX(last_read_at, ?) WHERE conv_id = ? AND email = ?').bind(last, convId, me.email).run();
  const nameOf = (e: string) => ms.find(u => u.email === e)?.name ?? e;
  return {
    id: c.id,
    isGroup: !!c.is_group,
    members: ms,
    listening: listen.map(l => ({email: l.email, name: nameOf(l.email), title: l.title})),
    messages: msgs.map(m => ({
      id: m.id,
      type: m.type as ChatMessage['type'],
      from: m.sender,
      at: m.created_at,
      text: m.text ?? '',
      song: m.order_id ? (songs.get(m.order_id) ?? null) : null,
      hearts: hearts.get(m.id) ?? [],
    })),
  };
}

/** Tim tai khoan theo email chinh xac (khong goi y, khong liet ke). */
export async function findUser(env: Env, raw: unknown): Promise<ChatUser | null> {
  const email = normEmail(raw);
  if (!isEmail(email)) return null;
  const r = await env.DB.prepare('SELECT email, name FROM users WHERE email = ?').bind(email).first<ChatUser>();
  return r ?? null;
}

async function sys(env: Env, convId: string, sender: string, text: string, at = Date.now()) {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO messages (id, conv_id, sender, type, text, created_at) VALUES (?, ?, ?, 'sys', ?, ?)").bind(uid('m'), convId, sender, text, at),
    env.DB.prepare('UPDATE convs SET updated_at = ? WHERE id = ?').bind(at, convId),
  ]);
}

/** Cuoc tro chuyen 2 nguoi voi `email` (co roi thi dung lai). */
export async function directWith(env: Env, me: User, raw: unknown): Promise<string> {
  const other = await findUser(env, raw);
  if (!other) throw new AuthError('Email này chưa có tài khoản Solsong.');
  if (other.email === me.email) throw new AuthError('Đây là email của bạn.');
  const ex = await env.DB.prepare(
    `SELECT c.id FROM convs c
     JOIN conv_members a ON a.conv_id = c.id AND a.email = ?
     JOIN conv_members b ON b.conv_id = c.id AND b.email = ?
     WHERE c.is_group = 0 LIMIT 1`,
  )
    .bind(me.email, other.email)
    .first<{id: string}>();
  if (ex) return ex.id;
  const id = uid('c');
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO convs (id, created_at, created_by, is_group, updated_at) VALUES (?, ?, ?, 0, ?)').bind(id, now, me.email, now),
    env.DB.prepare('INSERT INTO conv_members (conv_id, email, added_at, last_read_at) VALUES (?, ?, ?, ?)').bind(id, me.email, now, now),
    env.DB.prepare('INSERT INTO conv_members (conv_id, email, added_at) VALUES (?, ?, ?)').bind(id, other.email, now + 1),
  ]);
  await sys(env, id, me.email, `${me.name} đã bắt đầu cuộc trò chuyện`, now);
  return id;
}

/** Them nguoi vao cuoc tro chuyen (thanh nhom). */
export async function addMember(env: Env, me: User, convId: string, raw: unknown) {
  if (!(await isMember(env, convId, me.email))) throw new AuthError('Bạn không ở trong cuộc trò chuyện này.');
  const other = await findUser(env, raw);
  if (!other) throw new AuthError('Email này chưa có tài khoản Solsong.');
  if (await isMember(env, convId, other.email)) return;
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM conv_members WHERE conv_id = ?').bind(convId).first<{n: number}>();
  if ((n?.n ?? 0) >= MAX_MEMBERS) throw new AuthError(`Mỗi cuộc trò chuyện tối đa ${MAX_MEMBERS} người.`);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO conv_members (conv_id, email, added_at) VALUES (?, ?, ?)').bind(convId, other.email, Date.now()),
    env.DB.prepare('UPDATE convs SET is_group = 1 WHERE id = ?').bind(convId),
  ]);
  await sys(env, convId, me.email, `${me.name} đã thêm ${other.name} vào cuộc trò chuyện`);
}

/** Gui tin chu hoac bai hat (chi bai cua chinh minh). */
export async function postMessage(env: Env, me: User, convId: string, body: {type?: unknown; text?: unknown; orderId?: unknown}) {
  if (!(await isMember(env, convId, me.email))) throw new AuthError('Bạn không ở trong cuộc trò chuyện này.');
  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM messages WHERE sender = ? AND created_at > ?')
    .bind(me.email, Date.now() - 60_000)
    .first<{n: number}>();
  if ((recent?.n ?? 0) >= MAX_PER_MIN) throw new AuthError('Bạn gửi hơi nhanh, chờ một chút nhé.', 429);
  const now = Date.now();
  let text: string | null = null;
  let orderId: string | null = null;
  if (body.type === 'song') {
    orderId = String(body.orderId ?? '');
    const o = await env.DB.prepare('SELECT owner_email, stage FROM orders WHERE id = ?').bind(orderId).first<{owner_email: string | null; stage: string}>();
    if (!o || o.owner_email !== me.email) throw new AuthError('Chỉ gửi được bài hát của chính bạn.');
    if (o.stage !== 'ready') throw new AuthError('Bài hát chưa xong.');
  } else {
    text = String(body.text ?? '').trim().slice(0, MAX_TEXT);
    if (!text) throw new AuthError('Tin nhắn trống.');
  }
  await env.DB.batch([
    env.DB.prepare('INSERT INTO messages (id, conv_id, sender, type, text, order_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(uid('m'), convId, me.email, orderId ? 'song' : 'text', text, orderId, now),
    env.DB.prepare('UPDATE convs SET updated_at = ? WHERE id = ?').bind(now, convId),
    env.DB.prepare('UPDATE conv_members SET last_read_at = ? WHERE conv_id = ? AND email = ?').bind(now, convId, me.email),
  ]);
}

export async function toggleHeart(env: Env, me: User, messageId: string) {
  const m = await env.DB.prepare('SELECT conv_id FROM messages WHERE id = ?').bind(messageId).first<{conv_id: string}>();
  if (!m || !(await isMember(env, m.conv_id, me.email))) throw new AuthError('Không tìm thấy tin nhắn.');
  const r = await env.DB.prepare('DELETE FROM hearts WHERE message_id = ? AND email = ?').bind(messageId, me.email).run();
  if (!r.meta.changes) await env.DB.prepare('INSERT INTO hearts (message_id, email) VALUES (?, ?)').bind(messageId, me.email).run();
}

/** Nhip "dang nghe" (title rong = dung nghe). */
export async function setListening(env: Env, me: User, convId: string, title: unknown) {
  if (!(await isMember(env, convId, me.email))) return;
  const t = String(title ?? '').slice(0, 120);
  if (!t) {
    await env.DB.prepare('DELETE FROM listening WHERE conv_id = ? AND email = ?').bind(convId, me.email).run();
    return;
  }
  await env.DB.prepare(
    'INSERT INTO listening (conv_id, email, title, at) VALUES (?, ?, ?, ?) ON CONFLICT(conv_id, email) DO UPDATE SET title = excluded.title, at = excluded.at',
  )
    .bind(convId, me.email, t, Date.now())
    .run();
}

/** So cuoc tro chuyen (thong ke o trang tai khoan). */
export async function convCount(env: Env, email: string) {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM conv_members WHERE email = ?').bind(email).first<{n: number}>();
  return r?.n ?? 0;
}

