// Cac trang chinh sach (/chinh-sach/<slug>): noi dung Markdown trong src/content/policies, chep nguyen van tu ban cong ty gui.
import website from '../content/policies/chinh-sach-website.md?raw';
import privacy from '../content/policies/chinh-sach-bao-mat.md?raw';
import claims from '../content/policies/giai-quyet-khieu-nai.md?raw';
import price from '../content/policies/chinh-sach-gia.md?raw';
import payment from '../content/policies/chinh-sach-thanh-toan.md?raw';
import terms from '../content/policies/dieu-kien-dich-vu.md?raw';
import refund from '../content/policies/cung-cap-dich-vu-va-hoan-tien.md?raw';

export const POLICY_BASE = '/chinh-sach';

/** Thu tu hien o chan trang va cot ben trang chinh sach. `short`: ten ngan cho chan trang. */
export const POLICIES = [
  {slug: 'chinh-sach-website', short: 'Chính sách website', md: website},
  {slug: 'dieu-kien-dich-vu', short: 'Điều kiện sử dụng', md: terms},
  {slug: 'chinh-sach-bao-mat', short: 'Chính sách bảo mật', md: privacy},
  {slug: 'chinh-sach-gia', short: 'Chính sách giá', md: price},
  {slug: 'chinh-sach-thanh-toan', short: 'Chính sách thanh toán', md: payment},
  {slug: 'cung-cap-dich-vu-va-hoan-tien', short: 'Cung cấp dịch vụ & hoàn tiền', md: refund},
  {slug: 'giai-quyet-khieu-nai', short: 'Giải quyết khiếu nại', md: claims},
].map(p => ({...p, title: p.md.match(/^# (.+)$/m)?.[1].trim() ?? p.short}));

export type Policy = (typeof POLICIES)[number];

export const policyHref = (slug: string) => `${POLICY_BASE}/${slug}${new URLSearchParams(location.search).has('mock') ? '?mock=1' : ''}`;

/** Trang chinh sach dang mo theo duong dan, hoac null. */
export function policyFromPath(path: string): Policy | null | undefined {
  const m = path.replace(/\/$/, '').match(/^\/chinh-sach(?:\/([a-z0-9-]+))?$/);
  if (!m) return undefined;
  return m[1] ? POLICIES.find(p => p.slug === m[1]) ?? null : POLICIES[0];
}

// ── Markdown toi thieu cho cac file chinh sach: tieu de, doan, danh sach, bang, **dam**. ──
export type Block =
  | {t: 'h1' | 'h2' | 'h3' | 'p'; text: string}
  | {t: 'meta'; lines: string[]}
  | {t: 'ul' | 'ol'; items: string[]}
  | {t: 'table'; head: string[]; align: ('left' | 'right' | 'center')[]; rows: string[][]};

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map(c => c.trim());

export function parseMd(md: string): Block[] {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) {
      i++;
      continue;
    }
    const h = l.match(/^(#{1,3}) (.+)$/);
    if (h) {
      out.push({t: (['h1', 'h2', 'h3'] as const)[h[1].length - 1], text: h[2].trim()});
      i++;
      continue;
    }
    if (/^\s*\|/.test(l) && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] ?? '')) {
      const head = cells(l);
      const align = cells(lines[i + 1]).map(c => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left'));
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push({t: 'table', head, align, rows});
      continue;
    }
    if (/^- /.test(l) || /^\d+\. /.test(l)) {
      const ordered = /^\d+\. /.test(l);
      const items: string[] = [];
      while (i < lines.length && (ordered ? /^\d+\. /.test(lines[i]) : /^- /.test(lines[i]))) items.push(lines[i++].replace(/^(- |\d+\. )/, '').trim());
      out.push({t: ordered ? 'ol' : 'ul', items});
      continue;
    }
    // Doan: gom cac dong lien nhau; dong ket thuc bang 2 dau cach la xuong dong (khoi thong tin dau trang)
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3} |- |\d+\. |\s*\|)/.test(lines[i])) para.push(lines[i++]);
    if (para.length > 1 && para.slice(0, -1).every(p => / {2}$/.test(p))) out.push({t: 'meta', lines: para.map(p => p.trim())});
    else out.push({t: 'p', text: para.map(p => p.trim()).join(' ')});
  }
  return out;
}

/** Ngay cap nhat ghi trong file ("Ngày cập nhật: dd/mm/yyyy"). */
export const updatedOf = (md: string) => md.match(/Ngày cập nhật:\*\*\s*([\d/]+)/)?.[1] ?? null;
