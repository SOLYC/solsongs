// Goi `wrangler deploy` kem ten nguoi deploy va commit, de watchdog bao vao nhom "ai vua dua ban nao len".
//   node tools/deploy.mjs [tham so cua wrangler deploy]
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {releaseNotes} from './release_notes.mjs';

const git = (...a) => execFileSync('git', a, {encoding: 'utf8'}).trim();
/** Chi giu chu, so, khoang trang: chuoi nay di qua shell. */
const clean = (s, max) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^A-Za-z0-9 .,:/()_-]/g, '').trim().slice(0, max).trim();
// Worker chi doc lai duoc tag (toi da 100 byte), nen gop ca ba vao day
const tag = clean(`${git('rev-parse', '--short=7', 'HEAD')} ${git('config', 'user.name')}: ${git('log', '-1', '--format=%s')}`, 95);
const args = process.argv.slice(2).join(' ');

// Huong dan quan tri viet cho ban thu v1 (co Access chan). Ban chinh con mo qua workers.dev, khong qua Access: khong dua trang nay len
if (!/(^|\s)(--env[= ]|-e )\s*staging(\s|$)/.test(args)) rmSync(join('dist', 'admin-huong-dan.html'), {force: true});

// Danh sach thay doi cho bot: ghi truoc khi deploy, bot thay ban moi moi doc. Hong thi van deploy, bot chi bao ten ban
const dir = mkdtempSync(join(tmpdir(), 'solsong-'));
try {
  const file = join(dir, 'notes.json');
  writeFileSync(file, JSON.stringify(releaseNotes()));
  const put = spawnSync(`npx wrangler kv key put release/notes --path "${file}" --binding BLOBS --remote ${args}`, {shell: true, stdio: ['ignore', 'ignore', 'inherit']});
  if (put.status) throw new Error('wrangler kv');
} catch (e) {
  console.warn(`Khong ghi duoc danh sach thay doi (${e.message}), van deploy.`);
} finally {
  rmSync(dir, {recursive: true, force: true});
}

const r = spawnSync(`npx wrangler deploy --tag "${tag}" ${args}`, {shell: true, stdio: 'inherit'});
process.exit(r.status ?? 1);
