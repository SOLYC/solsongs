// Tin "vua len ban moi": ke tung thay doi tu ban dang chay truoc do toi ban nay.
import type {Release, ReleaseItem} from '../shared/health';

const KIND: Record<ReleaseItem['kind'], string> = {new: '✨ Mới', fix: '🔧 Sửa', other: '📦 Khác'};
const ORDER = ['new', 'fix', 'other'];
/** Telegram cho 4096 ky tu mot tin; chua cho cho phan ket qua kiem tra. */
const ROOM = 2400;
const POINTS = 5;

/** null: khong biet thay doi gi (quay ve ban cu, deploy bang tay). `from`: ma cua ban truoc. */
export function changes(r: Release | null, sha: string, from: string): {text: string; bold: string[]; url?: string} | null {
  if (!r?.items.length || r.sha !== sha) return null;
  const end = r.items.findIndex(i => i.sha === from);
  // Khong thay ban truoc trong 30 lan gan nhat: chi ke lan cuoi
  const items = r.items.slice(0, end > 0 ? end : 1).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  const parts: string[] = [];
  const bold: string[] = [];
  let left = ROOM;
  for (const i of items) {
    const head = `${KIND[i.kind]}: ${i.title}`;
    const more = i.points.length - POINTS;
    const full = [head, ...i.points.slice(0, POINTS).map(p => `• ${p}`), ...(more > 0 ? [`… và ${more} điểm khác`] : [])].join('\n');
    // Het cho thi chi ke ten
    const part = full.length <= left ? full : head;
    if (part.length > left) break;
    left -= part.length + 2;
    parts.push(part);
    bold.push(head);
  }
  if (parts.length < items.length) parts.push(`… và ${items.length - parts.length} thay đổi khác`);
  return {text: parts.join('\n\n'), bold, ...(r.repo && end > 0 ? {url: `${r.repo}/compare/${from}...${sha}`} : {})};
}
