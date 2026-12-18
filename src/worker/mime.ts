// Dung thu MIME cho email (khong phu thuoc cloudflare:sockets de test duoc bang node).
import type {SmtpMail} from './gmailSmtp';

export const encoder = new TextEncoder();

export function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(binary);
}

/** Header tieng Viet: RFC 2047 encoded-word, cat doan <= 30 byte de dong khong qua dai. */
export function encodedWord(text: string): string {
  const words: string[] = [];
  let chunk = '';
  for (const char of text) {
    const next = chunk + char;
    if (chunk && encoder.encode(next).byteLength > 30) {
      words.push(`=?UTF-8?B?${base64(encoder.encode(chunk))}?=`);
      chunk = char;
    } else chunk = next;
  }
  if (chunk) words.push(`=?UTF-8?B?${base64(encoder.encode(chunk))}?=`);
  return words.join('\r\n ');
}

/** Noi dung base64, dong 76 ky tu. */
const b64Body = (s: string) =>
  base64(encoder.encode(s.replace(/\r?\n/g, '\r\n')))
    .replace(/.{1,76}/g, '$&\r\n')
    .trimEnd();

export function buildMessage(m: SmtpMail): string {
  const from = m.fromName ? `${encodedWord(m.fromName)} <${m.user}>` : `<${m.user}>`;
  const head = [`From: ${from}`, `To: <${m.recipient}>`, `Subject: ${encodedWord(m.subject)}`, `Date: ${new Date().toUTCString()}`, 'MIME-Version: 1.0'];
  if (m.replyTo && /^[^@\s<>]+@[^@\s<>]+$/.test(m.replyTo)) head.push(`Reply-To: <${m.replyTo}>`);
  if (!m.html) {
    return [...head, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64Body(m.text)].join('\r\n');
  }
  const boundary = `ss-${crypto.randomUUID()}`;
  return [
    ...head,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64Body(m.text),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64Body(m.html),
    `--${boundary}--`,
  ].join('\r\n');
}

