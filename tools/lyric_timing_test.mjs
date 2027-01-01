// Test do moc loi khi Whisper bia chu va khi bai hat bo mat mot doan loi. Dich vu gia, khong ton tien.
// Chay: node tools/lyric_timing_test.mjs
import {build} from 'esbuild';

const {outputFiles} = await build({
  stdin: {
    contents: `export {lyricSync, syncResult} from './src/worker/lyricSync'; export {voiceFromWav} from './src/worker/voice'; export {alignLyrics} from './src/worker/align';`,
    resolveDir: process.cwd(), loader: 'ts',
  },
  bundle: true, write: false, format: 'esm', platform: 'neutral', external: ['cloudflare:sockets'],
});
const {lyricSync, syncResult, voiceFromWav, alignLyrics} = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

let n = 0;
let bad = 0;
const ok = (name, cond, info = '') => {
  n++;
  if (!cond) {
    bad++;
    console.error(`HỎNG: ${name} ${info}`);
  }
};

// Bai 60s: 26s dau im, cau 1-2 hat luc 26-34, cau 5 hat luc 36-40, con lai im. Cau 3-4 co trong loi nhung khong ai hat.
const RATE = 16000;
const LINES = ['mái nhà có chị gặp em', 'chị mang bao vết thương đau', 'lắng nghe tiếng gió qua vườn', 'đi tiếp dù đường còn xa', 'bước tới ngày mai rạng ngời'].map(text => ({section: 'V', text, chorus: false}));
const at = {0: 26, 1: 30, 4: 36};
const sung = Object.entries(at).flatMap(([i, t]) => LINES[i].text.split(' ').map((word, k) => ({word, start: t + k * 0.55, end: t + k * 0.55 + 0.5})));
const pcm = new Int16Array(60 * RATE);
for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(Math.sin(i * 1.7) * 4);
for (const w of sung) for (let i = Math.round(w.start * RATE); i < (w.end - 0.1) * RATE; i++) pcm[i] = Math.round(Math.sin((i * 2 * Math.PI * 220) / RATE) * 9000);
const wav = new Uint8Array(44 + pcm.length * 2);
wav.set(new Uint8Array(pcm.buffer), 44);

const voice = voiceFromWav(wav);
ok('đoạn im không tính là có giọng', voice.sung(0, 25.5) === 0 && voice.sung(41, 60) === 0, `${voice.sung(0, 25.5)} ${voice.sung(41, 60)}`);
const cut = voice.pieces();
ok('cắt đoạn chỉ quanh chỗ có giọng', cut.length >= 1 && cut[0][0] > 25 && cut.at(-1)[1] < 42, JSON.stringify(cut));

// Chu bia o doan im, dung loi cau 3 va 4: khong duoc tinh la do duoc
const fake = LINES[2].text.split(' ').concat(LINES[3].text.split(' ')).map((word, k) => ({word, start: 45 + k, end: 45.5 + k}));
const t = alignLyrics(LINES, [...sung, ...fake], 60, voice);
ok('bỏ câu không ai hát', t?.length === 3 && t.every(l => l.measured), JSON.stringify(t?.map(l => [l.text, l.start])));
ok('câu có hát giữ đúng mốc', t?.every((l, i) => Math.abs(l.start - Object.values(at)[i]) < 0.15), JSON.stringify(t?.map(l => l.start)));
ok('không có giọng tách thì giữ đủ câu như cũ', alignLyrics(LINES, sung, 60)?.length === 5);

// Cau co hat ma Whisper khong nghe ra: van giu, khong bo oan
const miss = alignLyrics(LINES, sung.filter(w => w.start < 30 || w.start >= 36), 60, voice);
ok('câu có hát mà không nghe ra thì vẫn giữ', miss?.some(l => l.text === LINES[1].text && !l.measured), JSON.stringify(miss?.map(l => l.text)));

// Tron luong: luot dau Whisper tra chu rac, nghe lai theo doan thi dung
const kv = new Map();
const BLOBS = {
  get: async (k, type) => (kv.has(k) ? (type === 'json' ? JSON.parse(kv.get(k)) : kv.get(k)) : null),
  put: async (k, v) => void kv.set(k, v),
};
const stmt = {bind: () => stmt, run: async () => ({}), first: async () => null, all: async () => ({results: []})};
const DB = {prepare: () => stmt, batch: async () => []};
const env = {BLOBS, DB, SLIDES_URL: 'https://slides.test', SVC_TOKEN: 'svc'};
const JUNK = [{word: 'kabul', start: 1, end: 2}, {word: 'rats', start: 3, end: 4}];
let sent = [];
let reply = () => Response.json({words: sung, again: null, sec: 5});
globalThis.fetch = async (url, init) => {
  const u = new URL(url);
  if (u.host !== 'slides.test') throw new Error(`gọi lạ: ${url}`);
  if (u.pathname.startsWith('/stem/')) return new Response(wav);
  if (u.pathname === '/listen') {
    sent.push({size: init.body.get('file').size, hint: init.body.get('hint'), pieces: JSON.parse(init.body.get('pieces'))});
    return Response.json({callId: 'fc-hear'});
  }
  return reply();
};
const log = console.log;
console.log = console.warn = () => {};
const run = async id => {
  kv.set(`sync/${id}/0`, JSON.stringify({status: 'stem', call: 'fc-1', callAt: Date.now(), startedAt: Date.now(), processTries: 0, costUsd: 0, source: null, note: '', lines: null}));
  sent = [];
  return lyricSync(env, id, '0', LINES);
};
reply = () => Response.json({words: JUNK, again: sung, sec: 9});
const r = await run('aaaaaa');
ok('nghe lại theo đoạn cứu được bài', r.state === 'done' && r.timed?.length === 3 && r.source === 'modal', JSON.stringify(r));
ok('mốc đúng thời gian cả bài', Math.abs((r.timed?.[0].start ?? 0) - 26) < 0.15, r.timed?.[0].start);
ok('kết quả được lưu', (await syncResult(env, 'aaaaaa', '0'))?.timed?.length === 3);
ok('gửi đủ giọng, lời bài và các đoạn có giọng', sent.length === 1 && sent[0].size === wav.length && sent[0].hint.includes(LINES[4].text) && JSON.stringify(sent[0].pieces) === JSON.stringify(cut), JSON.stringify(sent));
reply = () => Response.json({words: sung, again: null, sec: 5});
ok('lượt đầu tốt thì dùng luôn', (await run('bbbbbb')).timed?.length === 3);
reply = () => Response.json({words: JUNK, again: JUNK, sec: 9});
const r3 = await run('cccccc');
ok('nghe không ra lời thì về mốc ước lượng', r3.state === 'done' && r3.timed === null, JSON.stringify(r3));

// Modal hong: con Cloudflare Whisper
env.AI = {run: async () => ({words: sung})};
reply = () => Response.json({detail: 'hết bộ nhớ'}, {status: 422});
const r4 = await run('dddddd');
ok('Modal hỏng thì dùng Cloudflare', r4.timed?.length === 3 && r4.source === 'cloudflare', JSON.stringify(r4));
// Modal nghe lau: luot nay thoi, luot sau hoi tiep viec cu, khong gui lai
reply = () => Response.json({status: 'running'}, {status: 202});
const realNow = Date.now;
const realTimer = globalThis.setTimeout;
let skip = 0;
Date.now = () => realNow() + skip;
globalThis.setTimeout = (f, ms, ...a) => { if (ms === 2000) { skip += ms; ms = 0; } return realTimer(f, ms, ...a); };
const state = () => JSON.parse(kv.get('sync/eeeeee/0'));
ok('chưa nghe xong thì chờ lượt sau', (await run('eeeeee')).state === 'running' && state().hear === 'fc-hear' && state().processTries === 0, JSON.stringify(state()));
ok('lượt sau vẫn chờ, không gửi lại', (await lyricSync(env, 'eeeeee', '0', LINES)).state === 'running' && sent.length === 1, sent.length);
reply = () => Response.json({words: sung, again: null, sec: 5});
const r5 = await lyricSync(env, 'eeeeee', '0', LINES);
ok('nghe xong thì lấy kết quả của việc cũ', r5.source === 'modal' && r5.timed?.length === 3 && sent.length === 1, JSON.stringify(r5));
ok('nhật ký tách giọng chỉ ghi một lần', state().log.filter(l => l.step === 'tách giọng').length === 1, JSON.stringify(state().log));
reply = () => Response.json({status: 'running'}, {status: 202});
await run('ffffff');
skip += 6 * 60_000;
const r6 = await lyricSync(env, 'ffffff', '0', LINES);
ok('Modal kẹt quá lâu thì dùng Cloudflare', r6.source === 'cloudflare' && r6.timed?.length === 3, JSON.stringify(r6));
Date.now = realNow;
globalThis.setTimeout = realTimer;

// Chu ngan dai: giong gia la chuoi tieng [dau, cuoi, bien do, ti le am cao]
const sing = (sec, notes) => {
  const buf = new Uint8Array(44 + sec * RATE * 2);
  const dv = new DataView(buf.buffer);
  for (let i = 0; i < sec * RATE; i++) {
    const n = notes.find(([a, b]) => i / RATE >= a && i / RATE < b);
    const x = n ? n[2] * (Math.sin((2 * Math.PI * 220 * i) / RATE) + n[3] * Math.sin((2 * Math.PI * 2600 * i) / RATE)) : Math.sin(i * 1.7) * 4;
    dv.setInt16(44 + i * 2, Math.round(x), true);
  }
  return voiceFromWav(buf);
};
const at1 = (text, words, v) => alignLyrics([{section: 'V', text, chorus: false}], words.map(([word, start, end]) => ({word, start, end})), 40, v)?.[0].words.map(w => +w.start.toFixed(2)) ?? [];
const near = (x, y) => Math.abs((x ?? -9) - y) <= 0.06;
const plain = [[2, 2.4, 6000, 0.1], [2.5, 2.9, 6000, 0.1], [3, 5.5, 6000, 0.1]];
let g = at1('dám hát ra', [['dám', 2, 2.45], ['hát', 2.45, 2.95], ['ra', 2.95, 5.5]], sing(40, plain));
ok('chữ ngân dài giữ mốc đầu chữ, không cắt còn 1,2 giây', near(g[2], 3), g);
g = at1('dám hát ra', [['dám', 2, 2.45], ['hát', 2.45, 2.95], ['ra', 2.95, 5.5], ...Array(5).fill(['ra', 30, 30])], sing(40, plain));
ok('bỏ chuỗi chữ bịa dài 0 giây ở cuối bài', near(g[2], 3), g);
g = at1('dám hát ra', [['dám', 2, 2.45], ['hát', 2.45, 2.95], ['ra', 30, 30.5]], sing(40, [...plain, [30, 31, 6000, 0.1]]));
ok('chữ khớp nhầm ở rất xa không kéo dài câu', g[2] < 6, g);
g = at1('này anh hát', [['này', 2, 2.4], ['anh', 2.4, 4.4], ['hát', 4.4, 4.9]], sing(40, [[2, 2.4, 6000, 0.1], [4, 4.35, 6000, 0.1], [4.45, 5, 6000, 0.1]]));
ok('chữ sau khoảng lặng chờ tới lúc giọng bật lên', near(g[1], 4), g);
g = at1('em vững vàng', [['em', 2, 2.45], ['vững', 2.45, 3], ['vàng', 3, 5.5]], sing(40, [[2, 2.4, 6000, 0.1], [2.5, 3.6, 6000, 0.01], [3.6, 5.5, 6000, 0.35]]));
ok('hát liền hơi thì bắt chỗ đổi âm sắc', near(g[2], 3.6), g);
g = at1('cô ơi em', [['bay', 1, 2], ['cô', 3.4, 3.4], ['ơi', 3.4, 3.8], ['em', 3.8, 4.3]], sing(40, [[1, 2, 6000, 0.1], [2.8, 3.3, 6000, 0.1], [3.4, 3.75, 6000, 0.1], [3.85, 4.3, 6000, 0.1]]));
ok('chữ đầu câu dài 0 giây thì tìm lại chỗ bật lên', near(g[0], 2.8), g);
console.log = log;
if (bad) process.exit(1);
console.log(`Đạt cả ${n} kiểm tra`);
