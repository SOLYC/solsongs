// Kiem tra tron luong viet loi trong Miniflare: don moi, dich vu AI hong roi song lai, don cu ghi nguoi viet khac, viet loi moi.
// OpenAI va RunningHub la ban gia, khong ton tien.     node tools/lyrics_flow_test.mjs
import {execSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readdirSync, readFileSync} from 'node:fs';
import {convertV4MiniflareOptions, Miniflare, Response as R} from 'miniflare';

const OUT = '.wrangler/lyrics-test';
execSync(`npx wrangler deploy --dry-run --outdir ${OUT}`, {stdio: 'pipe'});
let pass = 0;
const bad = [];
const ok = (name, cond, extra = '') => (cond ? pass++ : bad.push(`${name} ${extra}`));

const S = (name, kind, lines) => ({name, kind, lines});
const LYRICS = {title: 'Mẹ Thu ơi', sections: [S('Verse 1', 'verse', ['Con nhớ mẹ']), S('Chorus', 'chorus', ['Mẹ Thu ơi'])]};
let openai = 200;
let rh = 200;
let llm = [];
const suno = [];
const answer = b => {
  if (b.reasoning_effort === 'medium') return LYRICS;
  return /music director/i.test(b.messages[0].content)
    ? {style: 'soft piano, strings, slow groove, warm bass', vocal: 'warm', bpm: 72, exclude: [], arrangement: {verse: 'soft piano'}}
    : {narrator: 'con', recipient: 'mẹ', emotion: 'nhớ', details: ['đạp xe'], message: 'thương mẹ'};
};
async function outboundService(req) {
  const u = new URL(req.url);
  const b = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
  if (u.host === 'api.openai.com') {
    llm.push('oa');
    return openai === 200 ? R.json({choices: [{message: {content: JSON.stringify(answer(b))}}], usage: {prompt_tokens: 10, completion_tokens: 5}}) : R.json({error: {message: 'x'}}, {status: openai});
  }
  if (u.pathname.endsWith('/chat/completions')) {
    llm.push('rh');
    const text = JSON.stringify(answer(b));
    return rh === 200 ? new R(`data: ${JSON.stringify({choices: [{delta: {content: text}, finish_reason: 'stop'}], usage: {prompt_tokens: 10, completion_tokens: 5}})}\n\ndata: [DONE]\n\n`) : new R('<html>502</html>', {status: rh});
  }
  if (u.pathname.includes('suno')) {
    suno.push(b);
    return R.json({taskId: `s${suno.length}`});
  }
  if (u.pathname.endsWith('/query')) return R.json({taskId: b.taskId, status: 'RUNNING'});
  return new R('blocked', {status: 599});
}
const mf = new Miniflare(convertV4MiniflareOptions({
  modules: true, script: readFileSync(`${OUT}/index.js`, 'utf8'), compatibilityDate: '2026-11-01', port: 0, d1Databases: {DB: 'lyrics-test'}, kvNamespaces: ['BLOBS'],
  serviceBindings: {ASSETS: () => new R('x')},
  bindings: {APP_ENV: 'staging', APP_BASE_URL: 'https://v1.test', RUNNINGHUB_API_KEY: 'k', OPENAI_API_KEY: 'o'},
  outboundService,
}));
const db = await mf.getD1Database('DB');
const statements = sql => `${sql.replace(/--.*$/gm, '')};`.match(/\s*CREATE TRIGGER[\s\S]*?END;|[^;]+;/g)?.map(s => s.trim()).filter(s => !/^;*$/.test(s)) ?? [];
for (const f of readdirSync('migrations').sort()) for (const s of statements(readFileSync(`migrations/${f}`, 'utf8'))) await db.prepare(s).run();

const answers = {rel: 'me', you: 'mẹ', me: 'con', name: 'Thu', occ: 'sinh_nhat', genre: 'ballad', voice: 'female', tempo: 'vua', mood: 'cam_dong', decade: '2020s', inst: 'auto', qualities: '', memories: 'Mẹ đạp xe', dedication: '', sender: ''};
const brief = {name: 'Thu', you: 'mẹ', me: 'con', occLabel: 'Sinh nhật', genreLabel: 'Ballad Việt', sender: '', dedication: '', memories: ['Mẹ đạp xe'], qualities: '', voice: 'female'};
const add = async (id, more = {}) => {
  const o = {id, created_at: Date.now(), updated_at: Date.now(), stage: 'lyrics', writer: 'sol', answers: JSON.stringify({...answers, writer: more.writer ?? 'sol'}), brief: JSON.stringify(brief), round: 0, owner_token: `tok${id}`, email_status: 'skipped', ...more};
  await db.prepare(`INSERT INTO orders (${Object.keys(o).join(',')}) VALUES (${Object.keys(o).map(() => '?').join(',')})`).bind(...Object.values(o)).run();
};
// Phien dang nhap gia trong database cua test: tao lai bai can dang nhap
const insert = async (table, o) => {
  const {results} = await db.prepare(`PRAGMA table_info(${table})`).all();
  const v = Object.fromEntries(results.filter(c => c.name in o || (c.notnull && c.dflt_value === null)).map(c => [c.name, o[c.name] ?? (/INT/i.test(c.type) ? 1 : 'x')]));
  await db.prepare(`INSERT INTO ${table} (${Object.keys(v).join(',')}) VALUES (${Object.keys(v).map(() => '?').join(',')})`).bind(...Object.values(v)).run();
};
await insert('users', {email: 'a@b.test', name: 'A', created_at: Date.now(), last_seen_at: Date.now()});
await insert('sessions', {token_hash: createHash('sha256').update('phien').digest('hex'), email: 'a@b.test', created_at: Date.now(), expires_at: Date.now() + 1e9});
const row = id => db.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first();
const call = async (id, path = '', body) => {
  llm = [];
  const r = await mf.dispatchFetch(`https://v1.test/api/orders/${id}${path}`, {method: body ? 'POST' : 'GET', headers: {'X-Order-Token': `tok${id}`, Cookie: 'ss_sid=phien', 'Content-Type': 'application/json'}, body: body && JSON.stringify(body)});
  await r.text();
  return r.status;
};
const finish = async id => {
  for (let i = 0; i < 5 && (await row(id)).stage === 'lyrics'; i++) await call(id);
  return row(id);
};

await add('new00001');
await call('new00001');
ok('chi goi RunningHub', llm.length >= 2 && llm.every(x => x === 'rh'), llm.join());
let o = await finish('new00001');
ok('toi buoc thu am', o.stage === 'producer' && o.round >= 1 && o.llm_tokens > 0 && suno.length === 1, `${o.stage} ${o.error}`);
ok('co phan tich va phoi nhac', JSON.parse(o.brief).analysis.message === 'thương mẹ' && suno[0].prompt.includes('soft piano') && suno[0].tags.includes('slow groove'));

await add('old00001', {writer: 'claude'});
o = await finish('old00001');
ok('don cu ghi nguoi viet khac van chay', o.stage === 'producer', o.error);

rh = 502;
await add('rh000001');
o = await finish('rh000001');
ok('RunningHub hong: OpenAI lam tiep', o.stage === 'producer' && llm.includes('oa'), `${o.stage} ${llm}`);

openai = 503;
await add('down0001');
await call('down0001');
o = await row('down0001');
ok('hong ca hai: cho, khong tinh luot', o.stage === 'lyrics' && o.round === 0 && o.busy_until > Date.now() + 20_000, `${o.stage} ${o.round}`);
openai = 200;
await db.prepare("UPDATE orders SET busy_until = NULL WHERE id = 'down0001'").run();
o = await finish('down0001');
ok('song lai: lam tiep', o.stage === 'producer', o.error);

await add('regen001', {stage: 'ready', owner_email: 'a@b.test', unlocked_at: Date.now(), lyrics: JSON.stringify(LYRICS), title: 'T', takes: '[{"audioUrl":"/a","coverUrl":null}]', chosen: 0});
const before = suno.length;
ok('nhan yeu cau viet loi moi', (await call('regen001', '/regen', {mode: 'lyrics'})) === 200);
await new Promise(r => setTimeout(r, 400));
ok('khong viet trong waitUntil', llm.length === 0 && JSON.parse((await row('regen001')).regens)[0].status === 'lyrics', llm.join());
await call('regen001');
const g = JSON.parse((await row('regen001')).regens)[0];
ok('lan hoi tiep viet loi va gui Suno', g.status === 'running' && suno.length === before + 1 && llm.length > 0, JSON.stringify(g).slice(0, 200));

await mf.dispose();
console.log(bad.length ? `${pass} đạt, ${bad.length} hỏng:\n${bad.join('\n')}` : `Đạt cả ${pass} kiểm tra`);
process.exit(bad.length ? 1 : 0);
