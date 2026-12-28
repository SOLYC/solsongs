// Email "Bai hat da xong" gui cho khach. Mockup: mockups/email-song-ready.html.
// Viet bang bang HTML + style inline vi Gmail/Outlook khong doc CSS ngoai va khong hien SVG.
// Font: Gmail khong tai web font; Georgia tren Windows vo dau tieng Viet nen tieu de dung Times New Roman.
import type {OrderView} from '../shared/catalog';

export type SongEmail = {subject: string; preheader: string; html: string; text: string};

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 4 cau dau cua diep khuc (hoac doan dau tien neu khong co diep khuc). */
export function chorusLines(v: OrderView, n = 4): string[] {
  const secs = v.lyrics ?? [];
  const sec = secs.find(s => s.kind === 'chorus' && s.lines.length) ?? secs.find(s => s.lines.length);
  return (sec?.lines ?? []).map(l => l.trim()).filter(Boolean).slice(0, n);
}

const abs = (origin: string, u: string | null) => (!u ? null : /^https?:/.test(u) ? u : origin + u);

const SERIF = "'Times New Roman',Times,serif";
const SANS = 'Arial,Helvetica,sans-serif';

/** `coverUrl`: link anh bia da ky (mailCoverUrl). Link tran trong don bi chan 403. */
export function songReadyEmail(v: OrderView, origin: string, coverUrl: string | null): SongEmail {
  const title = v.title?.trim() || (v.recipient ? `Bài hát cho ${v.recipient}` : 'Bài hát của bạn');
  const to = v.recipient.trim();
  const url = `${origin}/?order=${v.id}`;
  const cover = abs(origin, coverUrl);
  const lines = chorusLines(v);
  const meta = [to ? `Dành tặng <b style="color:#ffffff">${esc(to)}</b>` : 'Lời của bạn', v.occasion ? esc(v.occasion) : '']
    .filter(Boolean)
    .join(' · ');

  const subject = to ? `🎵 Bài hát tặng ${to} đã xong` : `🎵 Bài hát "${title}" đã xong`;
  const preheader = `"${title}" đang chờ bạn nghe thử.`;

  const step = (n: number, body: string) =>
    `<tr><td width="32" valign="top" style="padding:6px 0"><span style="display:inline-block;width:22px;height:22px;border-radius:11px;background:#fdebd8;color:#d4682a;font:700 12px/22px ${SANS};text-align:center">${n}</span></td><td style="padding:6px 0;font:14px/1.5 ${SANS};color:#33405a">${body}</td></tr>`;

  const coverCell = cover
    ? `<img src="${esc(cover)}" width="200" height="200" alt="" style="display:block;width:200px;height:200px;border-radius:16px;margin:0 auto;border:0;object-fit:cover">`
    : `<div style="width:200px;height:200px;border-radius:16px;margin:0 auto;background:#e7a0b4;background-image:linear-gradient(135deg,#f3c9a8,#e7a0b4 55%,#7A5AF8);font:56px/200px ${SANS};color:#ffffff;text-align:center">&#9835;</div>`;

  const lyricBlock = lines.length
    ? `<tr><td style="padding:26px 28px 4px" align="center">
<p style="margin:0 0 12px;font:700 11px ${SANS};letter-spacing:2px;color:#d4682a">TRÍCH ĐIỆP KHÚC</p>
<p style="margin:0;font:italic 17px/1.7 ${SERIF};color:#33405a">${lines.map(esc).join('<br>')}</p>
</td></tr>`
    : '';

  const html = `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f3ede3">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3ede3"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td align="center" style="padding:4px 0 18px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="vertical-align:middle;padding-right:10px"><img src="${origin}/email/logo.png" width="36" height="25" alt="" style="display:block;border:0"></td>
<td style="vertical-align:middle;font:700 20px ${SANS};color:#2a2440">Solsong</td>
</tr></table>
</td></tr>
<tr><td style="background:#fffdf9;border-radius:22px;overflow:hidden;border:1px solid #eadfce">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td align="center" bgcolor="#1c1a33" style="background:#1c1a33;background-image:linear-gradient(160deg,#2B1E3F,#141a2b 70%);border-radius:21px 21px 0 0;padding:28px 24px 26px">
<p style="margin:0 0 16px;font:700 11px ${SANS};letter-spacing:2.5px;color:#f6b27a">BÀI HÁT CỦA BẠN ĐÃ XONG</p>
${coverCell}
<h1 style="margin:20px 0 6px;font:700 26px/1.25 ${SERIF};color:#ffffff">${esc(title)}</h1>
<p style="margin:0;font:15px/1.5 ${SANS};color:#cfd5e3">${meta}</p>
</td></tr>
${lyricBlock}
<tr><td align="center" style="padding:24px 28px 8px">
<a href="${esc(url)}" style="display:inline-block;background:#F0506E;color:#ffffff;text-decoration:none;font:700 16px ${SANS};padding:15px 34px;border-radius:999px">&#9654;&nbsp; Nghe bài hát</a>
</td></tr>
<tr><td style="padding:18px 28px 6px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${step(1, 'Nghe thử 40 giây cả 2 bản và chọn bản bạn thích.')}
${step(2, 'Mở khoá để nghe và tải bản đầy đủ.')}
${step(3, `Gửi link bài hát cho ${esc(to)}, hoặc làm video lời bài hát.`)}
</table>
</td></tr>
<tr><td style="padding:14px 28px 26px">
<p style="margin:0;padding-top:14px;border-top:1px solid #eadfce;font:12.5px/1.6 ${SANS};color:#6f7486">Nút không bấm được? Mở link này:<br><a href="${esc(url)}" style="color:#d4682a;word-break:break-all">${esc(url)}</a></p>
</td></tr>
</table>
</td></tr>
<tr><td align="center" style="padding:20px 16px 8px;font:12px/1.6 ${SANS};color:#8a8296">
Bạn nhận email này vì đã tạo bài hát trên Solsong.<br>
<span style="letter-spacing:2.5px;font-size:10.5px">SOUND YOU CAN SEE</span> · <a href="${origin}" style="color:#8a8296">solsong.ai</a>
</td></tr>
</table>
</td></tr></table>
</body></html>`;

  const text = [
    'Xin chào,',
    '',
    `Bài hát "${title}" dành tặng ${to}${v.occasion ? ` (${v.occasion})` : ''} đã xong.`,
    ...(lines.length ? ['', ...lines.map(l => `  ${l}`)] : []),
    '',
    `Nghe bài hát: ${url}`,
    '',
    '1. Nghe thử 40 giây cả 2 bản và chọn bản bạn thích.',
    '2. Mở khoá để nghe và tải bản đầy đủ.',
    `3. Gửi link bài hát cho ${to}, hoặc làm video lời bài hát.`,
    '',
    'Solsong',
  ].join('\n');

  return {subject, preheader, html, text};
}
