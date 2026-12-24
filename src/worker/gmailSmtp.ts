// Gui mail qua Gmail SMTP (smtp.gmail.com:465, TLS) bang cloudflare:sockets, dang nhap bang App Password.
// Lay lai tu ban deploy 2026-12-04 cua Quan; them ten nguoi gui va phan HTML (multipart/alternative).
import {connect} from 'cloudflare:sockets';
import {base64, buildMessage, encoder} from './mime';

export type SmtpMail = {
  user: string;
  password: string;
  recipient: string;
  subject: string;
  /** Ban chu thuan (luon co, cho app mail khong hien HTML). */
  text: string;
  html?: string;
  /** Ten hien thi cua nguoi gui, vd "Solsong". */
  fromName?: string;
  /** Dia chi nhan khi bam "Tra loi" (vd email khach o thu bao khieu nai). */
  replyTo?: string;
};

const decoder = new TextDecoder();

class SmtpSession {
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private writer: WritableStreamDefaultWriter<Uint8Array>;
  private buffered = '';

  constructor(socket: Socket) {
    this.reader = socket.readable.getReader();
    this.writer = socket.writable.getWriter();
  }

  async command(command: string, expected: number): Promise<string> {
    if (command) await this.writer.write(encoder.encode(`${command}\r\n`));
    const lines: string[] = [];
    for (;;) {
      let end = this.buffered.indexOf('\r\n');
      while (end < 0) {
        const {value, done} = await this.reader.read();
        if (done) throw new Error('SMTP server closed the connection');
        this.buffered += decoder.decode(value, {stream: true});
        end = this.buffered.indexOf('\r\n');
      }
      const line = this.buffered.slice(0, end);
      this.buffered = this.buffered.slice(end + 2);
      lines.push(line);
      if (/^\d{3} /.test(line)) break;
      if (!/^\d{3}-/.test(line)) throw new Error('Invalid SMTP response');
    }
    const code = Number(lines.at(-1)?.slice(0, 3));
    if (code !== expected) throw new Error(`SMTP rejected command (${code})`);
    return lines.join('\n');
  }

  async close() {
    try {
      await this.reader.cancel();
    } catch {}
    try {
      this.writer.releaseLock();
    } catch {}
  }
}

async function withGmail(user: string, password: string, then?: (s: SmtpSession) => Promise<void>): Promise<void> {
  const socket = connect({hostname: 'smtp.gmail.com', port: 465}, {secureTransport: 'on', allowHalfOpen: false});
  const session = new SmtpSession(socket);
  try {
    await socket.opened;
    await session.command('', 220);
    await session.command('EHLO solsongs.app', 250);
    await session.command('AUTH LOGIN', 334);
    await session.command(base64(encoder.encode(user)), 334);
    await session.command(base64(encoder.encode(password.replace(/\s/g, ''))), 235);
    await then?.(session);
    await session.command('QUIT', 221);
  } finally {
    await session.close();
    try {
      await socket.close();
    } catch {}
  }
}

export const sendGmailSmtp = (m: SmtpMail): Promise<void> =>
  withGmail(m.user, m.password, async session => {
    await session.command(`MAIL FROM:<${m.user}>`, 250);
    await session.command(`RCPT TO:<${m.recipient}>`, 250);
    await session.command('DATA', 354);
    // Base64 khong co dong nao bat dau bang "." nen khong can dot-stuffing
    await session.command(`${buildMessage(m)}\r\n.`, 250);
  });

/** Dang nhap thu roi thoat, khong gui thu nao (watchdog kiem tra App Password con dung khong). */
export const checkGmailLogin = (user: string, password: string): Promise<void> => withGmail(user, password);
