// Khieu nai tu trang /khieu-nai: kiem du lieu, luu D1 (+ anh vao KV), email bao ve hop thu ho tro va email xac nhan cho khach.
import {CLAIM_FILE_TYPES, CLAIM_ISSUES, CLAIM_KINDS, CLAIM_LIMITS as L, CLAIMANT_ROLES, type ClaimInput, type ClaimKind} from '../shared/claims';
import {isEmail, normEmail} from './auth';
import {sendGmailSmtp} from './gmailSmtp';
import type {Env} from './pipeline';

// Kenh ho tro theo chinh sach tiep nhan khieu nai (src/content/policies/giai-quyet-khieu-nai.md).
const DEFAULT_INBOX = 'support@solsong.ai';
const MAX_PER_DAY = 5;
/** Link xem anh trong email noi bo het han sau 180 ngay. */
export const CLAIM_FILE_TTL_MS = 180 * 24 * 3600 * 1000;

export class ClaimError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 413 | 415 | 429 = 400,
  ) {
    super(message);
  }
}

type FileIn = {name: string; type: string; data: ArrayBuffer};
type Meta = {userEmail: string | null; ip: string | null; ua: string | null; origin: string};

const text = (v: unknown, max: number) =>
  String(v ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .trim()
    .slice(0, max);
const line = (v: unknown, max: number) => text(v, max).replace(/\s+/g, ' ');

/** Kiem tra va chuan hoa du lieu khach gui. */
export function cleanClaim(raw: unknown, userEmail: string | null): ClaimInput {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const kind = b.kind as ClaimKind;
  if (!(kind in CLAIM_KINDS)) throw new ClaimError('Chọn loại khiếu nại.');
  const issue = line(b.issue, 120);
  if (!CLAIM_ISSUES[kind].includes(issue)) throw new ClaimError('Chọn vấn đề gặp phải.');
  const name = line(b.name, L.nameMax);
  if (name.length < 2) throw new ClaimError('Nhập họ tên.');
  const email = userEmail ?? normEmail(b.email);
  if (!isEmail(email)) throw new ClaimError('Email chưa đúng định dạng.');
  const phone = line(b.phone, L.phoneMax);
  if (phone && !/^[+\d][\d .()-]{6,}$/.test(phone)) throw new ClaimError('Số điện thoại chưa đúng.');
  const description = text(b.description, L.descMax + 1);
  if (description.length < L.descMin) throw new ClaimError(`Mô tả cần ít nhất ${L.descMin} ký tự.`);
  if (description.length > L.descMax) throw new ClaimError(`Mô tả tối đa ${L.descMax} ký tự.`);
  if (b.consent !== true) throw new ClaimError('Cần đồng ý cho dùng thông tin để xử lý khiếu nại.');
  const out: ClaimInput = {kind, issue, name, email, phone: phone || undefined, orderRef: line(b.orderRef, L.refMax) || undefined, description, consent: true};
  if (kind === 'copyright') {
    const links = text(b.links, L.linksMax);
    if (!/https?:\/\/\S+|\/[sa]\/[a-z0-9]{4,16}/i.test(links)) throw new ClaimError('Dán link nội dung trên Solsong.');
    const work = text(b.work, L.workMax);
    if (work.length < 5) throw new ClaimError('Mô tả tác phẩm gốc của bạn.');
    const role = line(b.role, 80);
    if (!CLAIMANT_ROLES.includes(role)) throw new ClaimError('Chọn bạn là ai với tác phẩm này.');
    if (b.truthful !== true || b.takedown !== true) throw new ClaimError('Cần xác nhận 2 cam kết về bản quyền.');
    Object.assign(out, {links, work, role, truthful: true, takedown: true});
  }
  return out;
}

export function checkFiles(files: FileIn[]) {
  if (files.length > L.files) throw new ClaimError(`Tối đa ${L.files} ảnh.`);
  for (const f of files) {
    if (!CLAIM_FILE_TYPES.includes(f.type)) throw new ClaimError('Chỉ nhận ảnh JPG, PNG, WEBP hoặc HEIC.', 415);
    if (f.data.byteLength > L.fileBytes) throw new ClaimError('Mỗi ảnh tối đa 5 MB.', 413);
  }
}

/** Ma khieu nai: KN-YYMMDD-XXXX (gio Viet Nam), bo cac ky tu de nham. */
function claimId(now: number) {
  const d = new Date(now + 7 * 3600_000).toISOString();
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const r = crypto.getRandomValues(new Uint8Array(4));
  return `KN-${d.slice(2, 4)}${d.slice(5, 7)}${d.slice(8, 10)}-${[...r].map(x => abc[x % abc.length]).join('')}`;
}

/** Tim don tu ma/link khach dan: /s/<share_code>, ?order=<id>, hoac ma tran. */
async function findOrder(env: Env, ref: string | undefined): Promise<string | null> {
  if (!ref) return null;
  const share = ref.match(/\/s\/([a-z0-9]{4,16})/i)?.[1];
  const id = ref.match(/[?&]order=([a-z0-9-]{4,40})/i)?.[1] ?? (/^[a-z0-9-]{4,40}$/i.test(ref) ? ref : null);
  if (share) {
    const r = await env.DB.prepare('SELECT id FROM orders WHERE share_code = ?').bind(share).first<{id: string}>();
    if (r) return r.id;
  }
  if (id) {
    const r = await env.DB.prepare('SELECT id FROM orders WHERE id = ? OR share_code = ?').bind(id, id).first<{id: string}>();
    if (r) return r.id;
  }
  return null;
}

export async function createClaim(env: Env, input: ClaimInput, files: FileIn[], meta: Meta) {
  const now = Date.now();
  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM claims WHERE email = ? AND created_at > ?')
    .bind(input.email, now - 24 * 3600_000)
    .first<{n: number}>();
  if ((recent?.n ?? 0) >= MAX_PER_DAY) throw new ClaimError('Email này đã gửi nhiều khiếu nại hôm nay. Cần gấp thì gửi email tới support@solsong.ai.', 429);

  const id = claimId(now);
  const fileToken = crypto.randomUUID().replace(/-/g, '');
  const orderId = await findOrder(env, input.orderRef);
  for (const [i, f] of files.entries()) {
    await env.BLOBS.put(`claim/${id}/${i}`, f.data, {metadata: {type: f.type, name: f.name.slice(0, 120)}});
  }
  const fileMeta = files.map(f => ({name: f.name.slice(0, 120), type: f.type, size: f.data.byteLength}));
  await env.DB.prepare(
    `INSERT INTO claims (id, created_at, kind, issue, name, email, phone, user_email, order_ref, order_id, description, links, work, role, files, file_token, consent_at, ip, user_agent, team)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      now,
      input.kind,
      input.issue,
      input.name,
      input.email,
      input.phone ?? null,
      meta.userEmail,
      input.orderRef ?? null,
      orderId,
      input.description,
      input.links ?? null,
      input.work ?? null,
      input.role ?? null,
      JSON.stringify(fileMeta),
      fileToken,
      now,
      meta.ip,
      meta.ua?.slice(0, 300) ?? null,
      input.kind === 'copyright' ? 'RT' : 'CS', // hang cho trong /admin
    )
    .run();
  return {id, orderId, fileToken, fileMeta, createdAt: now};
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]!);
const vnTime = (t: number) => new Date(t + 7 * 3600_000).toISOString().replace('T', ' ').slice(0, 16);

type Saved = Awaited<ReturnType<typeof createClaim>>;

function notifyMail(input: ClaimInput, s: Saved, meta: Meta) {
  const kind = CLAIM_KINDS[input.kind].label;
  const rows: [string, string][] = [
    ['Mã', s.id],
    ['Loại', kind],
    ['Vấn đề', input.issue],
    ['Khách', `${input.name} · ${input.email}${input.phone ? ` · ${input.phone}` : ' · (không có SĐT)'}${meta.userEmail ? ' · đã đăng nhập' : ''}`],
    ['Đơn liên quan', [input.orderRef, s.orderId && s.orderId !== input.orderRef ? `→ đơn ${s.orderId}` : s.orderId ? '' : input.orderRef ? '(không tìm thấy đơn)' : ''].filter(Boolean).join(' ') || '—'],
  ];
  if (s.orderId) rows.push(['Mở đơn', `${meta.origin}/?order=${s.orderId}`]);
  if (input.kind === 'copyright') rows.push(['Link nội dung', input.links!], ['Tác phẩm gốc', input.work!], ['Người khiếu nại là', input.role!], ['Cam kết', 'Đã xác nhận đúng sự thật và đồng ý tạm ẩn khi xác minh']);
  rows.push(['Mô tả', input.description]);
  const fileLinks = s.fileMeta.map((f, i) => [f.name, `${meta.origin}/api/claims/${s.id}/files/${i}?k=${s.fileToken}`] as const);
  if (fileLinks.length) rows.push(['Ảnh', fileLinks.map(([n, u]) => `${n}: ${u}`).join('\n')]);
  rows.push(['Gửi lúc', `${vnTime(s.createdAt)} (giờ VN) · IP ${meta.ip ?? '?'}`]);

  const subject = `[Khiếu nại · ${kind}] ${s.id}`;
  const textBody = `${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nBấm "Trả lời" để trả lời thẳng cho khách.`;
  const cell = (k: string, v: string) => {
    const val = k === 'Ảnh' ? fileLinks.map(([n, u]) => `<a href="${esc(u)}">${esc(n)}</a>`).join('<br>') : k === 'Mở đơn' ? `<a href="${esc(v)}">${esc(v)}</a>` : esc(v).replace(/\n/g, '<br>');
    return `<tr><td style="padding:7px 8px;border-top:1px solid #f0ebe2;color:#6f7486;width:140px;vertical-align:top">${esc(k)}</td><td style="padding:7px 8px;border-top:1px solid #f0ebe2;vertical-align:top">${val}</td></tr>`;
  };
  const html = `<!doctype html><html lang="vi"><body style="margin:0;font-family:Arial,sans-serif;color:#33405a;font-size:14px">
<div style="max-width:640px;padding:20px">
<p style="margin:0 0 12px;font-weight:700;color:#1d2a44">${esc(subject)}</p>
<table style="border-collapse:collapse;width:100%;font-size:13.5px">${rows.map(([k, v]) => cell(k, v)).join('')}</table>
<p style="margin:16px 0 0;color:#6f7486;font-size:12.5px">Bấm "Trả lời" để trả lời thẳng cho khách.</p>
</div></body></html>`;
  return {subject, text: textBody, html};
}

function ackMail(input: ClaimInput, s: Saved) {
  const subject = `Solsong đã nhận khiếu nại ${s.id}`;
  const textBody = `Chào ${input.name},\n\nSolsong đã nhận khiếu nại của bạn.\nMã khiếu nại: ${s.id}\nLoại: ${CLAIM_KINDS[input.kind].label}\nVấn đề: ${input.issue}\n\nChúng tôi sẽ phản hồi qua email này trong khoảng 12 giờ làm việc (tối đa 72 giờ làm việc nếu cần kiểm tra thêm). Muốn bổ sung thông tin, bạn chỉ cần trả lời email này.\n\nEmail: support@solsong.ai\nCÔNG TY TNHH SOLYC SPACES`;
  const html = `<!doctype html><html lang="vi"><body style="margin:0;background:#f6efe4;font-family:Arial,sans-serif;color:#221a33">
<div style="max-width:500px;margin:0 auto;padding:32px 20px">
<div style="background:#fff;border-radius:20px;padding:28px 26px">
<p style="margin:0 0 6px;font-size:12px;letter-spacing:.18em;font-weight:700;color:#c95a1e">SOLSONG</p>
<h1 style="margin:0 0 12px;font-family:Georgia,serif;font-weight:500;font-size:24px">Đã nhận khiếu nại của bạn</h1>
<p style="margin:0 0 14px;font-size:15px;line-height:1.6">Chào ${esc(input.name)}, cảm ơn bạn đã báo cho Solsong. Mã khiếu nại của bạn:</p>
<p style="margin:0 0 16px;font-size:22px;font-weight:800;letter-spacing:.08em;text-align:center;background:#faf6ef;border:1px dashed #d9c9b0;border-radius:12px;padding:10px">${s.id}</p>
<p style="margin:0 0 6px;font-size:14px;color:#6b6280">Loại: <b style="color:#221a33">${esc(CLAIM_KINDS[input.kind].label)}</b><br>Vấn đề: <b style="color:#221a33">${esc(input.issue)}</b></p>
<p style="margin:14px 0 0;font-size:14px;line-height:1.6">Chúng tôi sẽ phản hồi qua email này trong khoảng 12 giờ làm việc (tối đa 72 giờ làm việc nếu cần kiểm tra thêm). Muốn bổ sung thông tin, bạn chỉ cần trả lời email này.</p>
</div>
<p style="margin:16px 0 0;font-size:12px;color:#8a8199;text-align:center;line-height:1.6">support@solsong.ai<br>CÔNG TY TNHH SOLYC SPACES</p>
</div></body></html>`;
  return {subject, text: textBody, html};
}

/** Gui 2 email (chay sau khi da tra loi khach). Chua cau hinh SMTP (local) thi danh dau 'skipped'. */
export async function sendClaimMails(env: Env, input: ClaimInput, s: Saved, meta: Meta) {
  const user = env.SMTP_GMAIL_USER?.trim();
  const password = env.SMTP_GMAIL_APP_PASSWORD;
  const mark = (col: 'notify_status' | 'ack_status', v: string) => env.DB.prepare(`UPDATE claims SET ${col} = ? WHERE id = ?`).bind(v, s.id).run();
  if (!user || !password || env.DEV_LOGIN_CODES === '1') {
    await mark('notify_status', 'skipped');
    await mark('ack_status', 'skipped');
    return;
  }
  const inbox = env.CLAIMS_EMAIL?.trim() || DEFAULT_INBOX;
  const n = notifyMail(input, s, meta);
  await sendGmailSmtp({user, password, recipient: inbox, fromName: 'Solsong khiếu nại', replyTo: input.email, ...n}).then(
    () => mark('notify_status', 'sent'),
    () => mark('notify_status', 'failed'),
  );
  const a = ackMail(input, s);
  await sendGmailSmtp({user, password, recipient: input.email, fromName: 'Solsong', replyTo: inbox, ...a}).then(
    () => mark('ack_status', 'sent'),
    () => mark('ack_status', 'failed'),
  );
}
