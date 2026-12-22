// Chan deploy nham ban: solsong.ai chi deploy tu origin/main, v1.solsong.ai chi tu origin/v1.
// Dung: node tools/check_branch.mjs <main|v1>
import {execFileSync} from 'node:child_process';

const want = process.argv[2];
const git = (...a) => execFileSync('git', a, {encoding: 'utf8'}).trim();
const stop = m => {
  console.error(`\nDung deploy: ${m}\n`);
  process.exit(1);
};
if (want !== 'main' && want !== 'v1') stop('thieu ten nhanh (main hoac v1).');
git('fetch', '-q', 'origin', want);
if (git('rev-parse', 'HEAD') !== git('rev-parse', `origin/${want}`)) stop(`code dang mo khong khop origin/${want}. Merge va push vao ${want} truoc.`);
if (git('status', '--porcelain', '--untracked-files=no')) stop('con thay doi chua commit.');
