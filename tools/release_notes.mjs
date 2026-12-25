// Danh sach thay doi cua 30 lan merge gan nhat, lay tu PR, de bot ke chi tiet moi khi len ban moi.
//   node tools/release_notes.mjs     xem thu, khong ghi gi
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const run = (cmd, a) => execFileSync(cmd, a, {encoding: 'utf8', maxBuffer: 20e6, stdio: ['ignore', 'pipe', 'ignore']}).trim();
const KIND = {feat: 'new', fix: 'fix'};
const plain = s => s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
const cut = (s, max) => (s.length <= max ? s : `${s.slice(0, max).replace(/\s+\S*$/, '')}…`);

/** "feat(admin): nút mới" -> loai va ten. */
export function title(s) {
  const m = /^(\w+)(?:\([^)]*\))?!?:\s*(.+)$/.exec(s.trim());
  const t = plain(m ? m[2] : s);
  return {kind: KIND[m?.[1]] ?? 'other', title: cut(t[0].toUpperCase() + t.slice(1), 160)};
}

/** Cac gach dau dong trong muc "Có gì"; PR khong co muc do thi lay phan truoc muc kiem tra, deploy. */
export function points(body) {
  const l = body.replace(/\r/g, '').split('\n');
  const at = l.findIndex(x => /^#+\s*Có gì/i.test(x));
  const from = at < 0 ? 0 : at + 1;
  const len = l.slice(from).findIndex(x => (at < 0 ? /^(#+|\*\*).*(kiểm tra|deploy|test)/i : /^#+\s/).test(x));
  return l.slice(from, len < 0 ? undefined : from + len).filter(x => /^[-*] /.test(x)).map(x => cut(plain(x.slice(2)), 220)).filter(Boolean);
}

export function releaseNotes() {
  const read = range => run('git', ['log', '--first-parent', '-30', '--format=%H%x1f%s%x1f%b%x1e', range]).split('\x1e').map(x => x.trim()).filter(Boolean).map(x => x.split('\x1f'));
  const log = read('HEAD');
  let main = [];
  try {
    run('git', ['fetch', '-q', 'origin', 'main']);
    main = read('HEAD..origin/main');
  } catch {
    console.warn('Khong doc duoc nhanh main.');
  }
  let prs = [];
  try {
    prs = JSON.parse(run('gh', ['pr', 'list', '--state', 'merged', '--limit', '60', '--json', 'title,body,mergeCommit']));
  } catch {
    console.warn('Khong doc duoc PR (gh chua dang nhap?): bot chi bao ten thay doi.');
  }
  const repo = run('git', ['remote', 'get-url', 'origin']).replace(/^git@github\.com:/, 'https://github.com/').replace(/\.git$/, '');
  const item = ([sha, subject, body = '']) => {
    const pr = prs.find(p => p.mergeCommit?.oid === sha);
    const name = pr?.title ?? (subject.startsWith('Merge pull request') && body.split('\n')[0].trim() || subject);
    return {sha: sha.slice(0, 7), ...title(name), points: pr ? points(pr.body) : []};
  };
  return {
    sha: log[0][0].slice(0, 7),
    repo: /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(repo) ? repo : '',
    items: log.map(item),
    mainOnly: main.map(item),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) console.log(JSON.stringify(releaseNotes(), null, 1));
