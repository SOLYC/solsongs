// Goi `wrangler deploy` kem ten nguoi deploy va commit, de watchdog bao vao nhom "ai vua dua ban nao len".
//   node tools/deploy.mjs [tham so cua wrangler deploy]
import {execFileSync, spawnSync} from 'node:child_process';

const git = (...a) => execFileSync('git', a, {encoding: 'utf8'}).trim();
/** Chi giu chu, so, khoang trang: chuoi nay di qua shell. */
const clean = (s, max) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^A-Za-z0-9 .,:/()_-]/g, '').trim().slice(0, max).trim();
// Worker chi doc lai duoc tag (toi da 100 byte), nen gop ca ba vao day
const tag = clean(`${git('rev-parse', '--short=7', 'HEAD')} ${git('config', 'user.name')}: ${git('log', '-1', '--format=%s')}`, 95);
const r = spawnSync(`npx wrangler deploy --tag "${tag}" ${process.argv.slice(2).join(' ')}`, {shell: true, stdio: 'inherit'});
process.exit(r.status ?? 1);
