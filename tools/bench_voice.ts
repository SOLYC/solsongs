// Voice test for the support assistant: how well gpt-transcribe hears Vietnamese, and how long a spoken turn takes.
// Proposal: mockups/noi-chuyen-voi-bot.html. Results: docs/research/voice-chat.md
//   npx tsx tools/bench_voice.ts record        page at http://localhost:8791 to record the sentences (free)
//   npx tsx tools/bench_voice.ts synth         make stand-in recordings with AI voices, clean and noisy (about $0.05)
//   npx tsx tools/bench_voice.ts hear [name]   transcribe out/voice/<name>/NN.*, count wrong words (about $0.01 per person)
//   npx tsx tools/bench_voice.ts speak         read bot replies aloud with OpenAI voices, check them word for word (about $0.15)
//   npx tsx tools/bench_voice.ts minimax       same replies with MiniMax's Vietnamese voice through RunningHub (about $0.15)
//   npx tsx tools/bench_voice.ts turn [name] [short]   full turn: transcribe, answer (Terra), first sound (about $0.1); short: spoken-style replies
// Needs OPENAI_API_KEY or OPENAI_API_KEY_SOLSONG_V1 in .dev.vars (or DEV_VARS=path). ffmpeg for synth and speak.
// minimax also needs RUNNINGHUB_API_KEY or RUNNINGHUB_API_KEY_SOLSONG_V1.
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {costOf, isFailure, isSuccess, outputsOf, queryTask, submit} from '../src/worker/runninghub';
import {parseSupport, SUPPORT_FORMAT, supportSystem, supportUser, type SupportAccount} from '../src/worker/support';

const DIR = 'out/voice';
const get = (k: string) => readFileSync(process.env.DEV_VARS ?? '.dev.vars', 'utf-8').match(new RegExp(`^${k}\\s*=\\s*"?([^"\\r\\n]+)`, 'm'))?.[1];
const key = () => {
  const k = get('OPENAI_API_KEY') ?? get('OPENAI_API_KEY_SOLSONG_V1');
  if (!k) throw new Error('Missing OPENAI_API_KEY');
  return k;
};
const pad = (i: number) => String(i + 1).padStart(2, '0');

/** What customers would say: prices, orders, names, dialect words, and memories for a song. */
export const SAY = [
  'Giá một bài hát bao nhiêu tiền vậy?',
  'Mình trả tiền rồi mà bài Gửi vợ yêu vẫn bị khóa.',
  'Bài của tôi xong chưa?',
  'Mình bị trừ tiền hai lần cho bài Ngày mình cưới.',
  'Người nhận có cần tải ứng dụng để nghe không?',
  'Mình muốn làm một bài hát tặng mẹ nhân dịp sinh nhật.',
  'Má mình tên là Nguyễn Thị Tuyết, năm nay má bảy mươi tuổi.',
  'Mẹ dậy từ bốn giờ sáng đi chợ, tối về vẫn để phần cơm cho mình, lúc nào cũng nói là mẹ ăn rồi.',
  'Con gái mình tên Khánh Vy, ở nhà hay gọi là Bống.',
  'Hai vợ chồng mình gặp nhau ở Đà Lạt, hôm đó trời mưa to lắm, anh ấy nhường áo mưa cho mình rồi chạy xe về ướt hết.',
  'Mình muốn giọng nữ miền Nam, hát kiểu bolero nhẹ nhàng thôi.',
  'Chị ơi cho em hỏi, mua gói tải về rồi mà không tải được.',
  'Video bạn hát quay bao lâu thì xong?',
  'Bài này nghe không hợp, mình muốn hoàn tiền.',
  'Răng bài của tui lâu rứa, chờ hoài mà chưa chộ chi hết.',
  'Hổng nghe được gì hết trơn á, bấm hoài mà nó cứ im ru.',
  'Ông ngoại mất năm ngoái rồi, mình muốn làm một bài để cả nhà nhớ ông.',
  'Đổi giúp mình chữ anh thành chữ ba trong điệp khúc.',
  'Không phải, ý mình là bài thứ hai cơ.',
  'Ừ đúng rồi, chọn hướng đầu tiên đi.',
];
const KEYWORDS = ['Solsong', 'Gửi vợ yêu', 'Ngày mình cưới', 'bolero', 'ballad', 'acoustic', 'karaoke', 'điệp khúc'];
const PROMPT = 'Khách hàng Việt Nam nói chuyện với trợ lý Solsong về bài hát tặng người thân, giá, đơn hàng, thanh toán, hoặc kể một kỷ niệm.';

const REPLIES = [
  'Mỗi bài hát là 149.000₫, gồm nghe trọn bài, 2 lượt tạo lại và link để tặng. Bạn được nghe thử miễn phí trước nhé.',
  'Tiền đã về Solsong nhưng gói chưa mở, đây là lỗi phía Solsong. Bạn đừng trả thêm; bấm nút bên dưới để gửi nhân viên kiểm tra nhé.',
  'Giao dịch SS2812C07M, số tiền 149.000₫ cho bài “Gửi vợ yêu”, đã thu lúc 14:24 ngày 28/12/2026.',
  'Không cần bạn nhé. Người nhận chỉ cần mở link là nghe được.',
  'Mẹ dậy từ 4 giờ mà tối vẫn để phần cơm cho bạn. Lúc mở nồi cơm ra, bạn nhớ nhất điều gì?',
  'Mình chưa hứa trước được việc hoàn tiền, vì nhân viên sẽ xem và quyết định. Bạn nên gửi yêu cầu trong vòng 6 giờ kể từ lúc thanh toán.',
];

// ── Words ──
const words = (s: string) => s.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
/** Word edit distance. */
function wrong(a: string[], b: string[]): number {
  let row = b.map((_, j) => j + 1);
  row.unshift(0);
  a.forEach((x, i) => {
    const next = [i + 1];
    b.forEach((y, j) => next.push(Math.min(row[j + 1] + 1, next[j] + 1, row[j] + (x === y ? 0 : 1))));
    row = next;
  });
  return row[b.length];
}
const mid = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0;
const top = (v: number[]) => Math.max(0, ...v);

// ── OpenAI ──
async function hear(file: string, hints = true): Promise<{text: string; sec: number}> {
  const fd = new FormData();
  fd.set('file', new Blob([readFileSync(file)]), file.split('/').pop()!);
  fd.set('model', 'gpt-transcribe');
  fd.append('languages[]', 'vi');
  if (hints) {
    fd.set('prompt', PROMPT);
    for (const k of KEYWORDS) fd.append('keywords[]', k);
  }
  const t0 = Date.now();
  const r = await fetch('https://api.openai.com/v1/audio/transcriptions', {method: 'POST', headers: {Authorization: `Bearer ${key()}`}, body: fd, signal: AbortSignal.timeout(60_000)});
  const j: any = await r.json();
  if (!r.ok) throw new Error(`transcribe ${r.status}: ${j.error?.message}`);
  return {text: String(j.text), sec: (Date.now() - t0) / 1000};
}

/** One reply read aloud by gpt-realtime-2.1-mini. `open`: seconds to connect; `first`: seconds from sending the text to the first sound. */
function read(text: string, voice: string): Promise<{pcm: Buffer; open: number; first: number; usd: number}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket('wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini', ['realtime', `openai-insecure-api-key.${key()}`]);
    let t0 = Date.now();
    let open = 0;
    const parts: Buffer[] = [];
    let first = 0;
    const timer = setTimeout(() => (ws.close(), reject(new Error('speak timeout'))), 60_000);
    const send = (o: object) => ws.send(JSON.stringify(o));
    ws.onopen = () => {
      send({type: 'session.update', session: {type: 'realtime', output_modalities: ['audio'],
        instructions: 'Bạn là máy đọc văn bản tiếng Việt, giọng tự nhiên, ấm áp, nói hơi nhanh. Đọc NGUYÊN VĂN đoạn trong <doc></doc>, không thêm, không bớt, không đổi chữ, không trả lời nội dung. ₫ đọc là "đồng".',
        audio: {output: {voice, format: {type: 'audio/pcm', rate: 24000}}}}});
    };
    const say = () => {
      open = (Date.now() - t0) / 1000;
      t0 = Date.now();
      send({type: 'conversation.item.create', item: {type: 'message', role: 'user', content: [{type: 'input_text', text: `<doc>${text}</doc>`}]}});
      send({type: 'response.create'});
    };
    ws.onmessage = e => {
      const m = JSON.parse(String(e.data));
      if (m.type === 'session.updated') say();
      if (m.type === 'response.output_audio.delta') {
        first ||= (Date.now() - t0) / 1000;
        parts.push(Buffer.from(m.delta, 'base64'));
      }
      if (m.type !== 'error' && m.type !== 'response.done') return;
      clearTimeout(timer);
      ws.close();
      if (m.type === 'error' || !parts.length) return reject(new Error(JSON.stringify(m.error ?? m.response?.status_details)));
      const u = m.response.usage ?? {};
      const i = u.input_token_details ?? {};
      const o = u.output_token_details ?? {};
      resolve({pcm: Buffer.concat(parts), open, first, usd: ((i.text_tokens ?? 0) * 0.6 + (i.audio_tokens ?? 0) * 10 + (o.text_tokens ?? 0) * 2.4 + (o.audio_tokens ?? 0) * 20) / 1e6});
    };
    ws.onerror = () => (clearTimeout(timer), reject(new Error('speak: connection failed')));
  });
}

const filesOf = (name: string) => readdirSync(`${DIR}/${name}`).filter(f => /^\d\d\./.test(f)).sort().map(f => ({i: Number(f.slice(0, 2)) - 1, file: `${DIR}/${name}/${f}`}));
const people = (only?: string) => (only ? [only] : readdirSync(DIR, {withFileTypes: true}).filter(d => d.isDirectory() && d.name !== 'speak').map(d => d.name));
const ffmpeg = (args: string[], input?: Buffer) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], {input});

async function pool<T, R>(list: T[], n: number, run: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let at = 0;
  await Promise.all(Array.from({length: n}, async () => {
    while (at < list.length) {
      const i = at++;
      out[i] = await run(list[i]);
    }
  }));
  return out;
}

// ── Commands ──
/** AI voices are easier to hear than people: this only shows that Vietnamese works at all. */
async function synth() {
  for (const voice of ['marin', 'cedar']) {
    const clean = `${DIR}/ai-${voice}`;
    const noisy = `${clean}-on`;
    mkdirSync(clean, {recursive: true});
    mkdirSync(noisy, {recursive: true});
    await pool(SAY.map((_, i) => i), 5, async i => {
      const {pcm} = await read(SAY[i], voice);
      const raw = ['-f', 's16le', '-ar', '24000', '-ac', '1', '-i', 'pipe:0'];
      const opus = ['-c:a', 'libopus', '-b:a', '32k'];
      ffmpeg([...raw, ...opus, `${clean}/${pad(i)}.webm`], pcm);
      // Pink noise about 15 dB under the voice (steady noise only, no other people talking)
      ffmpeg([...raw, '-f', 'lavfi', '-i', 'anoisesrc=c=pink:a=0.09:r=24000', '-filter_complex', '[0]loudnorm=I=-20[v];[v][1]amix=inputs=2:duration=first:normalize=0', ...opus, `${noisy}/${pad(i)}.webm`], pcm);
    });
    console.log(clean, noisy);
  }
}

async function hearAll(only?: string) {
  const rows: object[] = [];
  for (const name of people(only)) {
    for (const hints of [true, false]) {
      const r = await pool(filesOf(name), 5, async ({i, file}) => {
        const h = await hear(file, hints);
        return {name, hints, n: i + 1, want: SAY[i], got: h.text, wrong: wrong(words(SAY[i]), words(h.text)), of: words(SAY[i]).length, sec: h.sec};
      });
      rows.push(...r);
      const bad = r.reduce((a, x) => a + x.wrong, 0);
      const of = r.reduce((a, x) => a + x.of, 0);
      console.log(`\n${name} · ${hints ? 'with' : 'no'} hints: ${bad}/${of} words wrong (${((bad / of) * 100).toFixed(1)}%), ${r.filter(x => !x.wrong).length}/${r.length} sentences exact, median ${mid(r.map(x => x.sec)).toFixed(2)}s, max ${top(r.map(x => x.sec)).toFixed(2)}s`);
      if (hints) for (const x of r.filter(x => x.wrong)) console.log(`  ${x.n}. ${x.want}\n     -> ${x.got}`);
    }
  }
  writeFileSync(`${DIR}/hear.json`, JSON.stringify(rows, null, 1));
}

async function speak() {
  mkdirSync(`${DIR}/speak`, {recursive: true});
  for (const voice of ['marin', 'cedar', 'coral', 'sage']) {
    const r = await pool(REPLIES.map((_, i) => i), 3, async i => {
      const s = await read(REPLIES[i], voice);
      const file = `${DIR}/speak/${voice}-${pad(i)}.mp3`;
      ffmpeg(['-f', 's16le', '-ar', '24000', '-ac', '1', '-i', 'pipe:0', '-b:a', '64k', file], s.pcm);
      return {...s, i, long: s.pcm.length / 48000, back: (await hear(file)).text};
    });
    console.log(`\n${voice}: connect median ${mid(r.map(x => x.open)).toFixed(2)}s · first sound median ${mid(r.map(x => x.first)).toFixed(2)}s, max ${top(r.map(x => x.first)).toFixed(2)}s · $${(r.reduce((a, x) => a + x.usd, 0) / r.length).toFixed(4)} per reply · ${(REPLIES.join('').length / r.reduce((a, x) => a + x.long, 0)).toFixed(1)} characters/s`);
    for (const x of r) console.log(`  ${x.i + 1}. ${REPLIES[x.i]}\n     -> ${x.back}`);
  }
}

/** MiniMax lists one Vietnamese system voice. Times include the RunningHub queue and a 0.3s poll. */
async function minimax() {
  const k = get('RUNNINGHUB_API_KEY') ?? get('RUNNINGHUB_API_KEY_SOLSONG_V1');
  if (!k) throw new Error('Missing RUNNINGHUB_API_KEY');
  mkdirSync(`${DIR}/speak`, {recursive: true});
  for (const model of ['turbo', 'hd']) {
    const r = await pool(REPLIES.map((_, i) => i), 2, async i => {
      const t0 = Date.now();
      const id = await submit(k, `rhart-audio/text-to-audio/speech-2.8-${model}`, {
        text: REPLIES[i].replace(/₫/g, ' đồng'), voice_id: 'Vietnamese_kindhearted_girl', speed: 1, emotion: 'neutral', enable_base64_output: false, english_normalization: false,
      });
      let t = await queryTask(k, id);
      while (!isSuccess(t.status) && !isFailure(t.status)) {
        if (Date.now() - t0 > 120_000) throw new Error(`minimax timeout, task ${id}`);
        await new Promise(x => setTimeout(x, 300));
        t = await queryTask(k, id);
      }
      const url = outputsOf(t, 'audio')[0]?.url;
      if (!url) throw new Error(`minimax ${t.status}: ${t.errorMessage}`);
      const bytes = Buffer.from(await (await fetch(url)).arrayBuffer());
      const sec = (Date.now() - t0) / 1000;
      const file = `${DIR}/speak/minimax-${model}-${pad(i)}.mp3`;
      writeFileSync(file, bytes);
      return {i, sec, usd: costOf(t), back: (await hear(file)).text};
    });
    console.log(`\nminimax ${model}: whole file median ${mid(r.map(x => x.sec)).toFixed(1)}s, max ${top(r.map(x => x.sec)).toFixed(1)}s · $${r.reduce((a, x) => a + x.usd, 0).toFixed(4)} for ${r.length}`);
    for (const x of r) console.log(`  ${x.i + 1}. (${x.sec.toFixed(1)}s) ${REPLIES[x.i]}\n     -> ${x.back}`);
  }
}

const H = 3600_000;
const minh = (now: number): SupportAccount => ({
  name: 'Minh', joinedAt: now - 72 * H,
  songs: [
    {title: 'Gửi vợ yêu', createdAt: now - 5 * H, state: 'Xong', unlockedAt: null, products: [], regensLeft: null, mail: 'đã gửi'},
    {title: 'Ngày mình cưới', createdAt: now - 30 * H, state: 'Xong', unlockedAt: now - 29 * H, products: ['Cơ bản'], regensLeft: 2, mail: 'đã gửi'},
  ],
  payments: [{ref: 'SS2812C07M', song: 'Gửi vợ yêu', amount: 149_000, items: ['Cơ bản'], status: 'Đã thu', createdAt: now - 1.2 * H, paidAt: now - 1.1 * H, note: 'đã thu nhưng chưa mở gói'}],
  claims: [],
});

/** Questions only (not the memories), one at a time like a real customer. */
const SHORT = `\n\nKHÁCH ĐANG NÓI CHUYỆN BẰNG GIỌNG: câu trả lời sẽ được đọc thành tiếng. Trả lời 1-2 câu ngắn, tối đa 150 ký tự, ý quan trọng nhất trước. Không đọc mã giao dịch, giờ, ngày: thẻ trên màn hình đã có. Vẫn giữ lời dặn đừng trả thêm tiền và các giới hạn ở trên.`;
async function turn(name = 'ai-marin', short = false) {
  const system = supportSystem(['1-gioi-thieu', '2-huong-dan', '3-tra-soat'].map(f => readFileSync(`src/content/support/${f}.md`, 'utf-8'))) + (short ? SHORT : '');
  const ask = new Set([1, 2, 3, 4, 5, 12, 13, 14]);
  const rows = [];
  for (const {i, file} of filesOf(name).filter(f => ask.has(f.i + 1))) {
    const h = await hear(file);
    const now = Date.now();
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', headers: {'Content-Type': 'application/json', Authorization: `Bearer ${key()}`}, signal: AbortSignal.timeout(60_000),
      body: JSON.stringify({model: 'gpt-6.1-terra', reasoning_effort: 'low', max_completion_tokens: 3000, response_format: SUPPORT_FORMAT,
        messages: [{role: 'system', content: system}, {role: 'user', content: supportUser(minh(now), [{from: 'khach', text: h.text}], now)}]}),
    });
    const j: any = await r.json();
    const reply = parseSupport(String(j.choices?.[0]?.message?.content ?? ''))?.reply;
    if (!reply) throw new Error(`Terra ${r.status}: ${j.error?.message}`);
    const think = (Date.now() - now) / 1000;
    const s = await read(reply, 'marin');
    rows.push({hear: h.sec, think, first: s.first, all: h.sec + think + s.first, chars: reply.length, long: s.pcm.length / 48000});
    console.log(`${i + 1}. hear ${h.sec.toFixed(1)} + think ${think.toFixed(1)} + first sound ${s.first.toFixed(1)} = ${(h.sec + think + s.first).toFixed(1)}s · ${reply.length} characters, ${(s.pcm.length / 48000).toFixed(0)}s long\n   ${h.text}\n   ${reply}`);
  }
  for (const k of ['hear', 'think', 'first', 'all', 'chars', 'long'] as const) console.log(k.padEnd(6), 'median', mid(rows.map(x => x[k])).toFixed(1), 'max', top(rows.map(x => x[k])).toFixed(1));
}

/** Local only: recordings of real people stay in out/ (git ignores it). */
function record() {
  const page = `<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Thu giọng thử</title>
<style>body{margin:0;background:#2b1e3f;color:#fff;font:17px/1.6 system-ui}main{max-width:680px;margin:auto;padding:32px 20px}input{font:inherit;padding:10px 14px;border-radius:10px;border:0;width:100%;margin:4px 0 24px}#s{font-size:30px;line-height:1.35;min-height:170px;margin:12px 0 20px}button{font:inherit;font-weight:600;min-height:48px;padding:8px 22px;border:0;border-radius:99px;background:#59477a;color:#fff;margin:0 8px 8px 0;cursor:pointer}#r{background:#ffc63d;color:#2b1e3f}#r.on{background:#f0506e;color:#fff}button:disabled{opacity:.4}audio{display:block;margin:16px 0}</style>
<main><label>Tên người nói và vùng miền, viết liền không dấu (ví dụ: lan-nam, minh-bac-on nếu thu chỗ ồn)<input id="who" autocomplete="off"></label><div id="n"></div><div id="s"></div>
<button id="r">Thu</button><button id="p">← Câu trước</button><button id="x">Câu sau →</button><audio id="a" controls hidden></audio><p id="m" role="status">Nói tự nhiên như đang hỏi thật, không cần đọc rõ từng chữ.</p></main>
<script>const S=${JSON.stringify(SAY)},$=i=>document.getElementById(i);let i=0,mr,done=new Set();
const draw=()=>{$('n').textContent='Câu '+(i+1)+' / '+S.length+(done.has(i)?' · đã thu':'');$('s').textContent=S[i];$('p').disabled=!i;$('x').disabled=i===S.length-1};
$('p').onclick=()=>{i--;$('a').hidden=true;draw()};$('x').onclick=()=>{i++;$('a').hidden=true;draw()};$('who').oninput=()=>{done.clear();draw()};
$('r').onclick=async()=>{if(mr){mr.stop();return}const who=$('who').value.trim();if(!/^[a-z0-9-]{2,40}$/.test(who)){$('m').textContent='Nhập tên trước, chỉ dùng chữ thường không dấu, số và gạch nối.';return}
let st;try{st=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}})}catch(e){$('m').textContent='Chưa mở được micro: '+e.name;return}
const at=i,c=[];mr=new MediaRecorder(st);mr.ondataavailable=e=>c.push(e.data);mr.onstop=async()=>{st.getTracks().forEach(t=>t.stop());const b=new Blob(c,{type:mr.mimeType});mr=null;$('r').className='';$('r').textContent='Thu';$('who').disabled=$('p').disabled=$('x').disabled=false;
const ok=await fetch('/save?who='+who+'&n='+at,{method:'POST',headers:{'Content-Type':b.type||'audio/webm'},body:b}).then(r=>r.ok,()=>false);if(ok)done.add(at);$('a').src=URL.createObjectURL(b);$('a').hidden=false;$('m').textContent=ok?'Đã lưu. Chưa ưng thì bấm Thu lại.':'Chưa lưu được, thu lại giúp nhé.';draw()};
mr.start();$('r').className='on';$('r').textContent='Dừng';$('who').disabled=$('p').disabled=$('x').disabled=true;$('m').textContent='Đang thu…'};draw()</script></html>`;
  createServer(async (q, r) => {
    const u = new URL(q.url!, 'http://localhost');
    if (q.method !== 'POST') return void r.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'}).end(page);
    const who = u.searchParams.get('who') ?? '';
    const n = Number(u.searchParams.get('n'));
    if (q.headers.origin !== 'http://localhost:8791' || !/^[a-z0-9-]{2,40}$/.test(who) || !(Number.isInteger(n) && n in SAY)) return void r.writeHead(400).end();
    const parts: Buffer[] = [];
    for await (const c of q) parts.push(c as Buffer);
    mkdirSync(`${DIR}/${who}`, {recursive: true});
    writeFileSync(`${DIR}/${who}/${pad(n)}.${/mp4/.test(q.headers['content-type'] ?? '') ? 'm4a' : 'webm'}`, Buffer.concat(parts));
    r.writeHead(204).end();
  }).listen(8791, 'localhost', () => console.log('http://localhost:8791'));
}

const [cmd, name, mode] = process.argv.slice(2);
if (!existsSync(DIR)) mkdirSync(DIR, {recursive: true});
if (cmd === 'record') record();
else if (cmd === 'synth') await synth();
else if (cmd === 'hear') await hearAll(name);
else if (cmd === 'speak') await speak();
else if (cmd === 'minimax') await minimax();
else if (cmd === 'turn') await turn(name, mode === 'short');
else console.log('record | synth | hear [name] | speak | minimax | turn [name] [short]');
