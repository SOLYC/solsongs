// Tao hai tai khoan dau tien cho /admin: mot QT (lap de nghi) va mot DH co uy quyen duyet (A03).
// --ad (tuy chon): Quan tri cao nhat, co moi quyen nhung van khong tu duyet viec minh lap.
// Tu do ve sau moi nguoi duoc moi va duyet ngay trong /admin.
//   node tools/admin_bootstrap.mjs --qt "email|Ten" --dh "email|Ten" [--ad "email|Ten"] > bootstrap.sql
//   npx wrangler d1 execute <database> --remote --file bootstrap.sql   (chi khi duoc phep; khong commit file nay)
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';

export function bootstrapSql({qt, dh, ad}, now = Date.now()) {
  const parse = (v, flag) => {
    const [email, name] = String(v ?? '').split('|').map(x => x.trim());
    if (!/^[^\s@']+@[^\s@']+\.[^\s@']+$/.test(email) || !name) throw new Error(`Thieu hoac sai ${flag} "email|Ten"`);
    return {email: email.toLowerCase(), name: name.replace(/'/g, "''")};
  };
  const a = parse(qt, '--qt');
  const b = parse(dh, '--dh');
  const top = ad ? parse(ad, '--ad') : null;
  if (new Set([a, b, top].filter(Boolean).map(p => p.email)).size !== (top ? 3 : 2)) throw new Error('QT, DH va AD phai la nhung nguoi khac nhau.');
  const id = p => `${p}_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const boss = id('nv');
  return [
    ...(top ? [`INSERT INTO staff (id, email, name, role, status, created_at) VALUES ('${id('nv')}', '${top.email}', '${top.name}', 'AD', 'invited', ${now});`] : []),
    `INSERT INTO staff (id, email, name, role, status, created_at) VALUES ('${id('nv')}', '${a.email}', '${a.name}', 'QT', 'invited', ${now});`,
    `INSERT INTO staff (id, email, name, role, status, created_at) VALUES ('${boss}', '${b.email}', '${b.name}', 'DH', 'invited', ${now});`,
    `INSERT INTO staff_delegations (id, staff_id, perm, starts_at, expires_at) VALUES ('${id('uq')}', '${boss}', 'A03', ${now}, ${now + 365 * 86400_000});`,
  ].join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arg = k => process.argv[process.argv.indexOf(k) + 1];
  try {
    console.log(bootstrapSql({qt: process.argv.includes('--qt') && arg('--qt'), dh: process.argv.includes('--dh') && arg('--dh'), ad: process.argv.includes('--ad') && (arg('--ad') || '-')}));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
