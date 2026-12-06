// Cham loi theo skill sol-songwriting (ref/sol-songwriting): cau truc 10 phan va 2 verse / 2 pre-chorus
// khop so tieng + bang/trac tung vi tri (port phan so cap cua scripts/check_lyrics.py). Van va thanh cuoi cau chi ghi chu.
// Chi kiem chu viet, khong xac nhan giai dieu.
import type {LyricSection} from '../shared/catalog';

const TONES: Record<string, string> = {'́': 'sắc', '̀': 'huyền', '̉': 'hỏi', '̃': 'ngã', '̣': 'nặng'};
const INITIALS = ['ngh', 'ng', 'nh', 'ch', 'tr', 'th', 'ph', 'kh', 'gh', 'gi', 'qu', 'b', 'c', 'd', 'đ', 'g', 'h', 'k', 'l',
  'm', 'n', 'p', 'r', 's', 't', 'v', 'x'];

export const toneOf = (w: string) => {
  for (const ch of w.toLowerCase().normalize('NFD')) if (TONES[ch]) return TONES[ch];
  return 'ngang';
};
/** B = ngang, huyen; T = sac, hoi, nga, nang. */
const btOf = (w: string) => (['ngang', 'huyền'].includes(toneOf(w)) ? 'B' : 'T');

const rhymeKey = (w: string) => {
  const b = [...w.toLowerCase().normalize('NFD')]
    .filter(c => !TONES[c])
    .join('')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}]/gu, '');
  for (const i of INITIALS) if (b.startsWith(i) && b.length > i.length) return b.slice(i.length);
  return b;
};

/** Tieng duoc hat: moi token chu/so la 1 am tiet (loi tieng Viet, so da viet bang chu theo prompt). */
export const syllables = (l: string) => l.normalize('NFC').match(/[\p{L}\p{N}]+/gu) ?? [];
const lastWord = (l: string) => syllables(l).pop() ?? '';

/** So 2 doan cung khung (Verse 1/2, Pre-Chorus 1/2). Tra ve loi cu the de AI sua dung cho. */
export function comparePair(a: LyricSection, b: LyricSection, label: string): string[] {
  const out: string[] = [];
  if (a.lines.length !== b.lines.length) out.push(`${label}: số câu khác nhau (${a.lines.length} và ${b.lines.length})`);
  a.lines.forEach((la, i) => {
    const lb = b.lines[i];
    if (lb === undefined) return;
    const sa = syllables(la);
    const sb = syllables(lb);
    if (sa.length !== sb.length) {
      out.push(`${label} câu ${i + 1}: ${sa.length} tiếng và ${sb.length} tiếng ("${la}" / "${lb}")`);
      return;
    }
    const ba = sa.map(btOf).join('');
    const bb = sb.map(btOf).join('');
    if (ba !== bb) {
      const pos = [...ba].flatMap((c, k) => (c !== bb[k] ? [k + 1] : []));
      out.push(`${label} câu ${i + 1}: bằng/trắc lệch ở tiếng thứ ${pos.join(', ')} (${ba} / ${bb}; "${la}" / "${lb}")`);
    }
  });
  return out;
}

export type Critique = {issues: string[]; notes: string[]; score: number; rhyme: number; flat: number};

export function critique(sections: LyricSection[], name: string): Critique {
  const issues: string[] = [];
  const notes: string[] = [];
  const sung = sections.flatMap(s => s.lines);
  const of = (k: LyricSection['kind']) => sections.filter(s => s.kind === k);

  // Cau truc du 10 phan: Intro, Verse 1, Pre-Chorus 1, Chorus, Verse 2, Pre-Chorus 2, Chorus, Bridge, Final Chorus, Outro
  const verses = of('verse');
  const pres = of('prechorus');
  if (verses.length !== 2) issues.push(`cần đúng 2 verse (đang có ${verses.length})`);
  if (pres.length !== 2) issues.push(`cần đúng 2 pre-chorus (đang có ${pres.length})`);
  if (of('chorus').length < 3) issues.push(`cần 3 lần điệp khúc gồm Final Chorus (đang có ${of('chorus').length})`);
  for (const k of ['intro', 'bridge', 'outro'] as const) if (!of(k).length) issues.push(`thiếu ${k}`);
  for (const s of sections) if (!s.lines.length) issues.push(`${s.name || s.kind} không có lời`);
  // Bai ~3 phut: khoang 29 cau ngan
  if (sung.length < 24) issues.push(`chỉ có ${sung.length} câu, bài đủ 10 phần cần ít nhất 24 câu`);
  if (sung.length > 34) issues.push(`có ${sung.length} câu, bài quá dài (tối đa 34 câu)`);
  const long = sung.filter(l => syllables(l).length > 9);
  if (long.length) issues.push(`${long.length} câu dài hơn 9 tiếng: ${long.slice(0, 3).map(l => `"${l}"`).join(', ')}`);

  // Hai verse va hai pre-chorus hat chung giai dieu
  if (verses.length === 2) issues.push(...comparePair(verses[0], verses[1], 'Verse 1/2'));
  if (pres.length === 2) issues.push(...comparePair(pres[0], pres[1], 'Pre-Chorus 1/2'));
  if (verses.length === 2) {
    const diff = verses[0].lines
      .map((l, i) => [toneOf(lastWord(l)), toneOf(lastWord(verses[1].lines[i] ?? ''))])
      .flatMap(([x, y], i) => (verses[1].lines[i] !== undefined && x !== y ? [i + 1] : []));
    if (diff.length) notes.push(`Verse 1/2: tiếng cuối câu ${diff.join(', ')} khác thanh (cùng bằng/trắc nhưng nên cùng thanh)`);
  }

  const last = name.trim().split(/\s+/).pop()!.toLowerCase();
  const chorus = of('chorus').flatMap(s => s.lines);
  if (!chorus.some(l => l.toLowerCase().includes(last))) issues.push('điệp khúc chưa có tên người nhận');

  let pairs = 0;
  let rh = 0;
  for (const s of sections)
    for (let i = 0; i + 1 < s.lines.length; i += 2) {
      pairs++;
      const ka = rhymeKey(lastWord(s.lines[i]));
      const kc = rhymeKey(lastWord(s.lines[i + 1]));
      if (ka === kc || (ka && kc && ka.slice(-1) === kc.slice(-1))) rh++;
    }
  const rhyme = pairs ? rh / pairs : 0;
  if (rhyme < 0.3) notes.push(`ít vần (${rh}/${pairs} cặp câu)`);
  const ends = sung.map(l => toneOf(lastWord(l)));
  const flat = ends.filter(t => t === 'ngang' || t === 'huyền').length / (ends.length || 1);
  if (flat < 0.5) notes.push(`chỉ ${Math.round(flat * 100)}% câu kết thanh bằng`);
  const score = Math.round(Math.max(0, 100 - 12 * issues.length - 4 * notes.length) * (0.8 + 0.2 * rhyme));
  return {issues, notes, score, rhyme, flat};
}
