// Doi key an toan: thu key MOI truoc, chay duoc moi ghi de key cu. Key khong hien ra man hinh, khong ghi vao file.
//   npm run key -- SMTP_GMAIL_APP_PASSWORD v1        (hoac live)
//   npm run key -- ALERT_WEBHOOK watchdog            (link webhook nhom chat)
import {spawnSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {Writable} from 'node:stream';
import tls from 'node:tls';
import {pathToFileURL} from 'node:url';

const WHERE = {
  v1: ['--env', 'staging'],
  live: ['--env', ''],
  watchdog: ['--config', 'wrangler.watchdog.jsonc'],
};

const post = async (url, key, body) => {
  const r = await fetch(url, {method: 'POST', headers: {'Content-Type': 'application/json', ...(key ? {Authorization: `Bearer ${key}`} : {})}, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000)});
  return {status: r.status, data: await r.json().catch(() => ({}))};
};

/** Dang nhap Gmail roi thoat, khong gui thu. */
export function gmailLogin(user, password, {host = 'smtp.gmail.com', port = 465, ...opt} = {}) {
  const b64 = s => Buffer.from(s).toString('base64');
  const steps = [['', 220], ['EHLO solsongs.app', 250], ['AUTH LOGIN', 334], [b64(user), 334], [b64(password.replace(/\s/g, '')), 235], ['QUIT', 221]];
  return new Promise((yes, no) => {
    const s = tls.connect({host, port, servername: host, ...opt});
    let i = 0;
    let buf = '';
    const stop = m => (s.destroy(), no(new Error(m)));
    s.setTimeout(20_000, () => stop('Gmail không trả lời'));
    s.on('error', () => no(new Error('không kết nối được Gmail')));
    s.on('data', d => {
      buf += d;
      const end = /^(\d{3}) .*\r\n/m.exec(buf);
      if (!end) return;
      buf = '';
      if (Number(end[1]) !== steps[i][1]) return stop(end[1] === '535' ? 'Gmail từ chối: sai email hoặc App Password (535)' : `Gmail trả lời ${end[1]}`);
      if (++i === steps.length) return s.end(), yes('đăng nhập Gmail được');
      s.write(`${steps[i][0]}\r\n`);
    });
  });
}

const TESTS = {
  async SMTP_GMAIL_APP_PASSWORD(key, ask) {
    const user = (await ask('Email Gmail đi với App Password này: ')).trim();
    return gmailLogin(user, key);
  },
  async RUNNINGHUB_API_KEY(key) {
    const {status, data} = await post('https://www.runninghub.ai/uc/openapi/accountStatus', key, {apikey: key});
    if (data.code !== 0 || data.data?.remainMoney == null) throw new Error(`RunningHub từ chối key (${data.code ?? status})`);
    return `key đúng, ví còn $${data.data.remainMoney}`;
  },
  async OPENAI_API_KEY(key) {
    const {status, data} = await post('https://api.openai.com/v1/chat/completions', key, {model: 'gpt-6.2-sol', max_completion_tokens: 4000, reasoning_effort: 'low', messages: [{role: 'user', content: 'Viết: OK'}]});
    if (status !== 200) throw new Error(`OpenAI từ chối (${status}, ${data.error?.code ?? data.error?.type ?? 'không rõ'})`);
    return 'gọi thử OpenAI được';
  },
  async TURNSTILE_SECRET(key) {
    const {data} = await post('https://challenges.cloudflare.com/turnstile/v0/siteverify', null, {secret: key, response: 'test'});
    if (!data['error-codes'] || data['error-codes'].some(c => c.includes('secret'))) throw new Error('khoá Turnstile sai');
    return 'khoá Turnstile đúng';
  },
  async ALERT_WEBHOOK(key) {
    if (!/^https:\/\//.test(key)) throw new Error('phải là một link https');
    const {post: send} = await import('../src/watchdog/chat.ts');
    if (!(await send(key, '👋 Watchdog Solsong đã nối vào nhóm này. Từ giờ web có lỗi, có bản mới hoặc sắp hết tiền sẽ báo ở đây.'))) throw new Error('nhóm chat không nhận tin');
    return 'đã gửi một tin thử vào nhóm, mày nhìn xem có chưa';
  },
};

function asker() {
  let hidden = false;
  const output = new Writable({write: (c, _, done) => (hidden || process.stdout.write(c), done())});
  const rl = createInterface({input: process.stdin, output, terminal: true});
  return {
    ask: q => new Promise(r => rl.question(q, r)),
    secret: q => new Promise(r => {
      process.stdout.write(q);
      hidden = true;
      rl.question('', v => {
        hidden = false;
        process.stdout.write('\n');
        r(v.trim());
      });
    }),
    close: () => rl.close(),
  };
}

async function main() {
  const [name, where] = process.argv.slice(2);
  if (!/^[A-Z][A-Z0-9_]+$/.test(name ?? '') || !WHERE[where]) {
    console.error('Dùng: npm run key -- <TÊN_KEY> <v1|live|watchdog>');
    process.exit(1);
  }
  const io = asker();
  const quit = m => (io.close(), console.error(`\n✗ ${m}\n  Key cũ vẫn giữ nguyên.`), process.exit(1));
  const key = await io.secret(`Dán ${name} mới rồi Enter (không hiện ra): `);
  if (!key) quit('chưa nhập gì');
  if (TESTS[name]) {
    console.log('Đang thử key mới...');
    try {
      console.log(`✓ ${await TESTS[name](key, io.ask)}`);
    } catch (e) {
      quit(`Key mới không dùng được: ${e.message}`);
    }
  } else if ((await io.ask(`Chưa có cách thử ${name}. Vẫn đổi? (gõ "doi"): `)).trim() !== 'doi') quit('đã dừng');
  if (where === 'live' && (await io.ask('Đây là solsong.ai, khách đang dùng thật. Gõ "live" để đổi: ')).trim() !== 'live') quit('đã dừng');
  io.close();
  const r = spawnSync('npx', ['wrangler', 'secret', 'put', name, ...WHERE[where].map(a => a || '""')], {input: key, shell: true, stdio: ['pipe', 'inherit', 'inherit']});
  if (r.status !== 0) {
    console.error('\n✗ Cloudflare chưa nhận key mới, xem lỗi ở trên.');
    process.exit(1);
  }
  console.log(where === 'watchdog' ? '\n✓ Xong.' : '\n✓ Xong. Watchdog sẽ tự kiểm tra lại toàn bộ và báo vào nhóm trong khoảng 2 phút.');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
