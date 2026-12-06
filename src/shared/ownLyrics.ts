// "Hat loi cua ban": khach dan loi co san. Giu nguyen tung chu, chi chia doan de pho nhac.
// Dung chung: Wizard xem truoc va kiem tra, worker chia doan va gui Suno.
import type {LyricSection} from './catalog';

/** Gioi han cua Suno v6 custom (truong `prompt` trong model-registry: toi da 5000 ky tu). */
export const OWN_MAX_CHARS = 5000;
export const OWN_MIN_LINES = 6;
/** Nhieu hon so cau nay thi bai kho gon trong ~2 phut: canh bao, va khong ep do dai khi gui Suno. */
export const OWN_LONG_LINES = 32;
/** Cau nhieu chu hon muc nay thi danh dau "kha dai". */
export const OWN_LONG_WORDS = 14;

type Kind = LyricSection['kind'];

/** Nhan doan khach tu ghi: [Điệp khúc], [Chorus], ĐK:, Verse 2:, (Bridge)... */
const WORDS = '(?:đk|điệp khúc|diep khuc|chorus|verse|lời|loi|đoạn|doan|phiên khúc|pre-?chorus|tiền điệp khúc|bridge|cầu nối|intro|mở đầu|outro|kết|vĩ thanh)\\s*\\d*';
// Ngoac vuong: nhan bat ky. Ngoac tron va chu tran: chi nhan quen thuoc, de "(x2)", "(cười)" van la loi.
const LABEL = new RegExp(`^\\s*(?:\\[([^\\]]{1,40})\\]|\\((${WORDS})\\)|(${WORDS})\\s*:?)\\s*$`, 'i');

function kindOf(label: string): Kind {
  const l = label.toLowerCase();
  if (/pre-?chorus|tiền điệp/.test(l)) return 'prechorus';
  if (/đk|điệp|diep|chorus|hook/.test(l)) return 'chorus';
  if (/bridge|cầu|cau noi/.test(l)) return 'bridge';
  if (/intro|mở đầu|mo dau/.test(l)) return 'intro';
  if (/outro|kết|ket|vĩ thanh/.test(l)) return 'outro';
  return 'verse';
}

const DEFAULT_NAME: Record<Kind, string> = {
  intro: 'Intro', verse: 'Verse', prechorus: 'Pre-Chorus', chorus: 'Điệp khúc', bridge: 'Bridge', outro: 'Outro',
};

/** Chia loi thanh doan. Co nhan thi theo nhan; khong co thi theo dong trong, doan lap lai nguyen van la dieu khuc. */
export function parseOwnLyrics(text: string): LyricSection[] {
  const out: {name: string; kind: Kind; labelled: boolean; lines: string[]}[] = [];
  let cur: (typeof out)[number] | null = null;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    const m = line.match(LABEL);
    if (m) {
      const label = (m[1] ?? m[2] ?? m[3]).trim();
      cur = {name: label, kind: kindOf(label), labelled: true, lines: []};
      out.push(cur);
      continue;
    }
    if (!line) {
      if (cur?.lines.length) cur = null;
      continue;
    }
    if (!cur) {
      cur = {name: '', kind: 'verse', labelled: false, lines: []};
      out.push(cur);
    }
    cur.lines.push(line);
  }
  const secs = out.filter(s => s.lines.length);
  // Khong nhan: doan xuat hien tu 2 lan tro len la dieu khuc
  const seen = new Map<string, number>();
  for (const s of secs) if (!s.labelled) seen.set(s.lines.join('\n').toLowerCase(), (seen.get(s.lines.join('\n').toLowerCase()) ?? 0) + 1);
  let verse = 0;
  return secs.map(s => {
    const kind = s.labelled ? s.kind : (seen.get(s.lines.join('\n').toLowerCase()) ?? 0) > 1 ? 'chorus' : 'verse';
    const name = s.labelled ? s.name : kind === 'verse' ? `Verse ${++verse}` : DEFAULT_NAME[kind];
    return {name, kind, lines: s.lines};
  });
}

export type OwnCheck = {sections: LyricSection[]; lines: number; chars: number; longLines: number; error: string | null; warning: string | null};

/** Kiem tra loi khach dan. `error` chan buoc tiep, `warning` chi nhac. */
export function checkOwnLyrics(text: string, minLines = OWN_MIN_LINES): OwnCheck {
  const sections = parseOwnLyrics(text);
  const lines = sections.reduce((n, s) => n + s.lines.length, 0);
  const chars = text.trim().length;
  const longLines = sections.flatMap(s => s.lines).filter(l => l.split(/\s+/).length > OWN_LONG_WORDS).length;
  let error: string | null = null;
  let warning: string | null = null;
  if (!chars) error = 'Dán lời bài hát của bạn vào ô bên trên.';
  else if (lines < minLines) error = `Lời hơi ngắn: cần ít nhất ${minLines} câu để thành một bài hát.`;
  else if (chars > OWN_MAX_CHARS) error = `Lời dài ${chars.toLocaleString('vi-VN')} ký tự, vượt giới hạn ${OWN_MAX_CHARS.toLocaleString('vi-VN')}. Hãy rút bớt vài đoạn.`;
  else if (lines > OWN_LONG_LINES) warning = `Lời có ${lines} câu: bài sẽ dài hơn 2 phút hoặc hát khá nhanh. Nên giữ khoảng 12–28 câu.`;
  else if (longLines) warning = `${longLines} câu khá dài (tô cam bên phải), có thể hát hơi dồn. Bạn có thể ngắt thành 2 dòng.`;
  return {sections, lines, chars, longLines, error, warning};
}

/** Ten bai khi khach de trong: cau dau dieu khuc (khong co thi cau dau bai). */
export function ownTitle(title: string, sections: LyricSection[]): string {
  const t = title.trim();
  if (t) return t.slice(0, 80);
  const first = (sections.find(s => s.kind === 'chorus') ?? sections[0])?.lines[0] ?? '';
  const clean = first.replace(/[,.;:!?…]+$/, '');
  return clean.length <= 60 ? clean : `${clean.slice(0, 60).replace(/\s+\S*$/, '')}…`;
}
