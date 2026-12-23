// Bao cao bai hat vi pham tu trang /s va /a (mockup mockups/bao-cao-vi-pham.html).
// Luu D1, email ve hop thu ho tro kem link Go bai / Khong vi pham (ky bang owner token cua don, chi server biet),
// du AUTO_HIDE_REPORTERS nguoi khac nhau bao cao thi tam go khoi link chia se trong luc cho team xem.
import {REPORT_NOTE_MAX, REPORT_REASONS, reportLabel, type ReportReason} from '../shared/reports';
import {isEmail, normEmail} from './auth';
import {sendGmailSmtp} from './gmailSmtp';
import {appOrigin, getByShareCode, getRow, type Env, type OrderRow} from './pipeline';

const DEFAULT_INBOX = 'support@solsong.ai';
/** So nguoi bao cao khac nhau de tu tam go bai (0 = tat). */
export const AUTO_HIDE_REPORTERS = 3;
const MAX_PER_DAY = 5;
const ACTION_TTL_MS = 30 * 24 * 3600_000;

export class ReportError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 429 = 400,
  ) {
    super(message);
  }
}

type Input = {share: string; reason: ReportReason; note: string | null; email: string | null};

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
async function hmac(key: string, msg: string) {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}
const same = (a: string, b: string) => a.length === b.length && [...a].reduce((d, ch, i) => d | (ch.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0;
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]!);
const vnTime = (t: number) => new Date(t + 7 * 3600_000).toISOString().replace('T', ' ').slice(0, 16);
const maskEmail = (e: string | null) => (e ? e.replace(/^(.)[^@]*(@.*)$/, '$1***$2') : '(không có)');

export function cleanReport(raw: unknown): Input {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const share = String(b.share ?? '').trim();
  if (!/^[A-Za-z0-9_-]{4,32}$/.test(share)) throw new ReportError('Không tìm thấy bài hát.', 404);
  const reason = b.reason as ReportReason;
  if (!REPORT_REASONS.some(r => r.key === reason)) throw new ReportError('Chọn lý do báo cáo.');
  const note = String(b.note ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
  if (note.length > REPORT_NOTE_MAX) throw new ReportError(`Ghi chú tối đa ${REPORT_NOTE_MAX} ký tự.`);
  const email = normEmail(b.email);
  if (email && !isEmail(email)) throw new ReportError('Email chưa đúng định dạng.');
  return {share, reason, note: note || null, email: email || null};
}

/** Luu bao cao. Moi nguoi chi tinh mot lan moi bai (ke tu lan team xem gan nhat). */
export async function createReport(env: Env, input: Input, ip: string | null) {
  const row = await getByShareCode(env, input.share);
  if (!row) throw new ReportError('Không tìm thấy bài hát.', 404);
  const now = Date.now();
  const reporter = await sha256(`solsong-report|${ip ?? 'unknown'}`);
  const today = await env.DB.prepare('SELECT COUNT(*) AS n FROM song_reports WHERE reporter = ? AND created_at > ?').bind(reporter, now - 86400_000).first<{n: number}>();
  if ((today?.n ?? 0) >= MAX_PER_DAY) throw new ReportError('Bạn đã gửi nhiều báo cáo hôm nay. Thử lại vào ngày mai.', 429);
  const since = row.report_cleared_at ?? 0;
  const dup = await env.DB.prepare('SELECT 1 FROM song_reports WHERE order_id = ? AND reporter = ? AND created_at > ?').bind(row.id, reporter, since).first();
  if (dup) return null; // da bao cao bai nay roi: tra loi nhu thuong, khong tinh them
  const id = `rp_${now.toString(36)}${crypto.randomUUID().slice(0, 6)}`;
  await env.DB.prepare('INSERT INTO song_reports (id, order_id, reason, note, email, reporter, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(id, row.id, input.reason, input.note, input.email, reporter, now)
    .run();
  const count = (await env.DB.prepare('SELECT COUNT(DISTINCT reporter) AS n FROM song_reports WHERE order_id = ? AND created_at > ?').bind(row.id, since).first<{n: number}>())?.n ?? 1;
  let autoHidden = false;
  if (AUTO_HIDE_REPORTERS > 0 && count >= AUTO_HIDE_REPORTERS) {
    const r = await env.DB.prepare("UPDATE orders SET removed_at = ?, removed_by = 'auto' WHERE id = ? AND removed_at IS NULL").bind(now, row.id).run();
    autoHidden = r.meta.changes === 1;
  }
  return {id, row, input, count, autoHidden, at: now};
}

type Saved = NonNullable<Awaited<ReturnType<typeof createReport>>>;
export type ReportAct = 'hide' | 'clear';

const actionSig = (row: OrderRow, act: ReportAct, exp: number) => hmac(row.owner_token, `report-${act}/${row.id}\n${exp}`);
export async function actionUrl(env: Env, row: OrderRow, act: ReportAct) {
  const exp = Date.now() + ACTION_TTL_MS;
  return `${appOrigin(env)}/api/reports/act?o=${row.id}&a=${act}&e=${exp}&s=${await actionSig(row, act, exp)}`;
}
export async function verifyAction(env: Env, id: string, act: string, exp: number, sig: string) {
  if ((act !== 'hide' && act !== 'clear') || !Number.isSafeInteger(exp) || exp < Date.now() || !/^[0-9a-f]{64}$/.test(sig)) return null;
  const row = await getRow(env, id);
  if (!row || !same(sig, await actionSig(row, act, exp))) return null;
  return {row, act: act as ReportAct};
}

const smtp = (env: Env) => {
  const user = env.SMTP_GMAIL_USER?.trim();
  const password = env.SMTP_GMAIL_APP_PASSWORD;
  return user && password && env.DEV_LOGIN_CODES !== '1' ? {user, password} : null;
};

/** Email bao team (chay sau khi da tra loi nguoi bao cao). */
export async function sendReportMail(env: Env, s: Saved) {
  const mark = (v: string) => env.DB.prepare('UPDATE song_reports SET notify_status = ? WHERE id = ?').bind(v, s.id).run();
  const cred = smtp(env);
  if (!cred) return mark('skipped');
  const origin = appOrigin(env);
  const title = s.row.title ?? 'Bài hát';
  const listen = `${origin}/s/${s.row.share_code}`;
  const [hide, clear] = await Promise.all([actionUrl(env, s.row, 'hide'), actionUrl(env, s.row, 'clear')]);
  const state = s.autoHidden ? `ĐÃ TỰ GỠ TẠM (đủ ${s.count} người báo cáo)` : `báo cáo thứ ${s.count} của bài này`;
  const rows: [string, string][] = [
    ['Lý do', reportLabel(s.input.reason)],
    ['Bài', `"${title}" (đơn ${s.row.id})`],
    ['Người tạo', maskEmail(s.row.owner_email)],
    ['Trạng thái', state],
    ['Ghi chú', s.input.note ?? '—'],
    ['Email người báo', s.input.email ?? '(không để lại)'],
    ['Gửi lúc', `${vnTime(s.at)} (giờ VN)`],
  ];
  const subject = `[Báo cáo bài hát] ${reportLabel(s.input.reason)} · "${title}"${s.autoHidden ? ' · đã tự gỡ tạm' : ''}`;
  const text = `${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nNghe bài: ${listen}\nGỡ bài: ${hide}\nKhông vi phạm (mở lại / bỏ qua): ${clear}`;
  const btn = (href: string, label: string, bg: string) =>
    `<a href="${esc(href)}" style="display:inline-block;margin:0 8px 8px 0;padding:10px 16px;border-radius:999px;background:${bg};color:#fff;text-decoration:none;font-weight:700">${label}</a>`;
  const html = `<!doctype html><html lang="vi"><body style="margin:0;font-family:Arial,sans-serif;color:#33405a;font-size:14px">
<div style="max-width:640px;padding:20px">
<p style="margin:0 0 12px;font-weight:700;color:#1d2a44">⚑ ${esc(subject)}</p>
<table style="border-collapse:collapse;width:100%;font-size:13.5px">${rows
    .map(([k, v]) => `<tr><td style="padding:7px 8px;border-top:1px solid #f0ebe2;color:#6f7486;width:140px;vertical-align:top">${esc(k)}</td><td style="padding:7px 8px;border-top:1px solid #f0ebe2">${esc(v).replace(/\n/g, '<br>')}</td></tr>`)
    .join('')}</table>
<p style="margin:16px 0 0">${btn(listen, 'Nghe bài', '#33405a')}${btn(hide, 'Gỡ bài', '#b5561f')}${btn(clear, 'Không vi phạm', '#5f7a5a')}</p>
<p style="margin:8px 0 0;color:#6f7486;font-size:12.5px">Link Gỡ bài / Không vi phạm mở trang xác nhận, dùng được 30 ngày.${s.input.email ? ' Bấm "Trả lời" để trả lời người báo cáo.' : ''}</p>
</div></body></html>`;
  const inbox = env.CLAIMS_EMAIL?.trim() || DEFAULT_INBOX;
  await sendGmailSmtp({...cred, recipient: inbox, fromName: 'Solsong báo cáo', ...(s.input.email ? {replyTo: s.input.email} : {}), subject, text, html}).then(
    () => mark('sent'),
    () => mark('failed'),
  );
}

/** Team bam Go bai / Khong vi pham. Go bai thi bao nguoi tao. */
export async function applyAction(env: Env, row: OrderRow, act: ReportAct) {
  const now = Date.now();
  if (act === 'hide') {
    await env.DB.prepare("UPDATE orders SET removed_at = COALESCE(removed_at, ?), removed_by = 'team' WHERE id = ?").bind(now, row.id).run();
    const cred = smtp(env);
    if (cred && row.owner_email && row.removed_by !== 'team') {
      const reasons = (await env.DB.prepare('SELECT DISTINCT reason FROM song_reports WHERE order_id = ? AND created_at > ?').bind(row.id, row.report_cleared_at ?? 0).all<{reason: string}>()).results.map(r => reportLabel(r.reason));
      await sendGmailSmtp({...cred, recipient: row.owner_email, fromName: 'Solsong', replyTo: env.CLAIMS_EMAIL?.trim() || DEFAULT_INBOX, ...removedMail(env, row, reasons)}).catch(() => {});
    }
  } else {
    await env.DB.prepare('UPDATE orders SET removed_at = NULL, removed_by = NULL, report_cleared_at = ? WHERE id = ?').bind(now, row.id).run();
  }
}

function removedMail(env: Env, row: OrderRow, reasons: string[]) {
  const title = row.title ?? 'Bài hát của bạn';
  const why = reasons.length ? reasons.join('; ') : 'Không phù hợp với chính sách nội dung';
  const claim = `${appOrigin(env)}/khieu-nai`;
  const subject = `Link chia sẻ bài "${title}" đã bị gỡ`;
  const text = `Chào bạn,\n\nSau khi nhận báo cáo từ người nghe, Solsong đã gỡ link chia sẻ của bài "${title}".\nLý do: ${why}.\n\nBài vẫn nằm trong tài khoản của bạn. Nếu bạn cho rằng đây là nhầm lẫn, hãy gửi khiếu nại tại ${claim} hoặc trả lời email này.\n\nsupport@solsong.ai\nCÔNG TY TNHH SOLYC SPACES`;
  const html = `<!doctype html><html lang="vi"><body style="margin:0;background:#f6efe4;font-family:Arial,sans-serif;color:#221a33">
<div style="max-width:500px;margin:0 auto;padding:32px 20px"><div style="background:#fff;border-radius:20px;padding:28px 26px">
<p style="margin:0 0 6px;font-size:12px;letter-spacing:.18em;font-weight:700;color:#c95a1e">SOLSONG</p>
<h1 style="margin:0 0 12px;font-family:Georgia,serif;font-weight:500;font-size:22px">Link chia sẻ bài hát đã bị gỡ</h1>
<p style="margin:0 0 12px;font-size:15px;line-height:1.6">Sau khi nhận báo cáo từ người nghe, Solsong đã gỡ link chia sẻ của bài <b>${esc(title)}</b>.</p>
<p style="margin:0 0 12px;font-size:14px;color:#6b6280">Lý do: <b style="color:#221a33">${esc(why)}</b></p>
<p style="margin:0 0 18px;font-size:14px;line-height:1.6">Bài vẫn nằm trong tài khoản của bạn. Nếu bạn cho rằng đây là nhầm lẫn, hãy gửi khiếu nại hoặc trả lời email này.</p>
<a href="${esc(claim)}" style="display:inline-block;padding:11px 18px;border-radius:999px;background:#c95a1e;color:#fff;text-decoration:none;font-weight:700">Gửi khiếu nại</a>
</div><p style="margin:16px 0 0;font-size:12px;color:#8a8199;text-align:center;line-height:1.6">support@solsong.ai<br>CÔNG TY TNHH SOLYC SPACES</p></div></body></html>`;
  return {subject, text, html};
}

/** Trang xac nhan cho team (GET chi hien nut; may quet link trong email khong tu go bai). */
export function actionPage(row: OrderRow, act: ReportAct, done: boolean, q: string) {
  const title = esc(row.title ?? 'Bài hát');
  const what = act === 'hide' ? 'Gỡ bài khỏi link chia sẻ' : 'Không vi phạm (mở lại link nếu đang gỡ)';
  const state = row.removed_at ? `Đang gỡ (${row.removed_by === 'team' ? 'team gỡ' : 'tự gỡ tạm do đủ báo cáo'})` : 'Đang hiện';
  const body = done
    ? `<h1>Xong</h1><p>${act === 'hide' ? 'Đã gỡ bài' : 'Đã đánh dấu không vi phạm'}: <b>"${title}"</b>.</p>`
    : `<h1>${what}?</h1><p>Bài <b>"${title}"</b> (đơn ${esc(row.id)}). Trạng thái hiện tại: ${state}.</p>
<form method="post" action="/api/reports/act?${esc(q)}"><button>${act === 'hide' ? 'Gỡ bài' : 'Không vi phạm'}</button></form>`;
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Báo cáo bài hát</title>
<style>body{font-family:Arial,sans-serif;background:#f6efe4;color:#221a33;display:grid;place-items:center;min-height:100vh;margin:0}main{background:#fff;border-radius:18px;padding:28px;max-width:420px}h1{font:500 22px Georgia,serif;margin:0 0 10px}button{margin-top:14px;padding:11px 20px;border:0;border-radius:999px;background:#c95a1e;color:#fff;font-weight:700;font-size:15px;cursor:pointer}</style>
</head><body><main>${body}</main></body></html>`;
}
