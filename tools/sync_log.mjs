// Nhat ky do moc phu de cua 1 don: ben nao tach giong, ben nao nghe loi, loi gi.
// Chay: node tools/sync_log.mjs <ma don> [ban] [--live]   (mac dinh doc ban thu v1). Chi doc, khong sua gi.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

const args = process.argv.slice(2).filter(a => a !== '--live');
const live = process.argv.includes('--live');
const [order, take] = args;
if (!/^[a-z0-9]{6,64}$/.test(order ?? '') || (take && !/^[a-z0-9_-]{1,20}$/.test(take))) {
  console.error('Dùng: node tools/sync_log.mjs <mã đơn> [bản] [--live]');
  process.exit(1);
}
// Lay account va namespace tu wrangler.jsonc: khoi dau tien la ban chinh, trong "staging" la v1
const conf = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
const part = live ? conf.slice(0, conf.indexOf('"staging"')) : conf.slice(conf.indexOf('"staging"'));
const ns = part.match(/"binding":\s*"BLOBS",\s*"id":\s*"([0-9a-f]{32})"/)?.[1];
const account = conf.match(/"account_id":\s*"([0-9a-f]{32})"/)?.[1] ?? process.env.CLOUDFLARE_ACCOUNT_ID;
if (!ns || !account) throw new Error('Không đọc được namespace BLOBS hoặc account_id');
const kv = (...a) =>
  execFileSync('npx', ['wrangler', 'kv', 'key', ...a, '--namespace-id', ns, '--remote'], {
    encoding: 'utf8', shell: true, maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'inherit'], env: {...process.env, CLOUDFLARE_ACCOUNT_ID: account},
  });

const names = take ? [`sync/${order}/${take}`] : JSON.parse(kv('list', '--prefix', `sync/${order}/`)).map(k => k.name);
if (!names.length) console.log('Đơn này chưa đo mốc phụ đề lần nào.');
for (const name of names) {
  const s = JSON.parse(kv('get', name));
  const n = s.lines?.filter(l => l.measured).length ?? 0;
  console.log(`\n${name}: ${s.status === 'done' ? (s.lines ? `đo được ${n}/${s.lines.length} câu, nguồn ${s.source}` : `hỏng, đang dùng mốc ước lượng (đợt ${s.rounds ?? '?'})`) : 'đang đo'}`);
  // Ban do truoc khi co muc nay: chi RunningHub tach
  console.log(`  tách bằng: ${s.stemBy ?? (s.lines ? 'RunningHub (bản cũ, trước khi có Modal)' : 'chưa tách được')}`);
  if (s.note) console.log(`  ghi chú: ${s.note}`);
  if (!s.log?.length) console.log('  (đo trước khi có nhật ký)');
  for (const l of s.log ?? [])
    console.log(`  ${new Date(l.at).toLocaleString('sv-SE')}  ${l.ok ? 'được' : 'LỖI '}  ${l.step} · ${l.by}${l.sec !== undefined ? ` · ${l.sec}s` : ''}  ${l.info}`);
}
