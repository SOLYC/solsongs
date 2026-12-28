// Xung ho trong loi: mo ta quan he cho AI va soat loi co dung cap xung ho khach chon khong.
import {walkAddress} from '../shared/address';
import {RELS, type Answers, type LyricSection} from '../shared/catalog';
import {syllables} from './critic';

const COUPLE = new Set(['chong', 'vo', 'nguoi_yeu_nu', 'nguoi_yeu_nam']);

/** "Người nhận là em trai của người hát; người hát là anh của người nhận." */
export function relationText(a: Pick<Answers, 'rel' | 'relPath'>): string {
  if (a.rel === 'ban_than_minh') return 'Người hát tự hát cho chính mình';
  const {steps} = walkAddress(a.rel, a.relPath);
  // "Mẹ / Má" -> "mẹ", "Cả ông và bà" -> "ông và bà"
  const tidy = (x?: string) => x?.toLowerCase().replace(/ \/ .*/, '').replace(/^cả /, '');
  const at = (k: string) => tidy(steps.find(s => s.asks === k)?.value);
  const age = at('age');
  const them = at('them') ?? (age ? `người ${age} người hát` : tidy(RELS[a.rel]));
  const self = at('self');
  return `Người nhận là ${them}${age ? '' : ' của người hát'}${self ? `; người hát là ${self} của người nhận` : ''}`;
}

/** Cap doi: "mình" con co nghia "hai ta" nen khong bat loi chu nay. */
export const isCouple = (rel: string) => COUPLE.has(rel);

const MALE = new Set(['anh', 'bố', 'ba', 'cha', 'tía', 'ông', 'chú', 'cậu', 'dượng']);
const FEMALE = new Set(['chị', 'mẹ', 'má', 'bà', 'cô', 'dì', 'mợ', 'thím']);
/** Khach de "Chọn giúp tôi": giong hat theo cach nguoi hat xung, khong ro thi null. */
export const voiceOfSelf = (me: string) => (MALE.has(me.toLowerCase()) ? 'male' : FEMALE.has(me.toLowerCase()) ? 'female' : null);

const KIN = ['anh', 'chị', 'em', 'bố', 'mẹ', 'ông', 'bà', 'cô', 'chú', 'bác', 'dì', 'cậu', 'cháu', 'thầy', 'bạn', 'người'];
/** "chúng mình", "nhà mình", "một mình"… khong phai nguoi hat tu xung. */
const MINH_BEFORE = new Set(['chúng', 'nhà', 'một', 'bọn', 'tụi', 'đứa', 'hai', 'gia', 'đình', 'anh', 'chị', 'em', 'mẹ', 'bố', 'con']);
const MINH_AFTER = new Set(['đã', 'vẫn', 'sẽ', 'đang', 'còn', 'từng', 'nhớ', 'thương', 'yêu', 'hát', 'muốn', 'chỉ', 'cứ', 'xin', 'biết', 'mong', 'kể', 'chúc', 'gửi', 'viết', 'ước', 'hứa']);

export type AddressCheck = {you: string; me: string; name: string; couple: boolean; facts: string};

/** Loi cu the de AI sua. Chi bat cho chac chan sai, vi moi luot sua ton them thoi gian cua khach. */
export function checkAddress(sections: LyricSection[], c: AddressCheck): string[] {
  const words = (s: string) => syllables(s).map(w => w.toLowerCase());
  const pad = (s: string) => ` ${words(s).join(' ')} `;
  const you = words(c.you).join(' ');
  const me = words(c.me).join(' ');
  const own = new Set([...words(c.you), ...words(c.me)]);
  const known = pad(`${c.name} ${c.facts}`);
  const lines = [...new Set(sections.flatMap(s => s.lines))];
  const all = lines.map(pad).join('|');
  const pair = you === me ? `xưng "${c.me}"` : `xưng "${c.me}", gọi "${c.you}"`;
  const out: string[] = [];
  if (!all.includes(` ${me} `)) out.push(`xưng hô: chưa có câu nào người hát xưng "${c.me}" (phải ${pair})`);
  if (you !== me && !all.includes(` ${you} `)) out.push(`xưng hô: chưa có câu nào gọi người nhận là "${c.you}" (phải ${pair})`);
  for (const l of lines) {
    const w = words(l);
    const bad = w.find((x, i) => {
      if (own.has(x)) return false;
      if (x === 'tớ' || x === 'tao' || (x === 'tôi' && w[i - 1] !== 'chúng')) return true;
      if (x === 'mình') return !c.couple && !MINH_BEFORE.has(w[i - 1]) && MINH_AFTER.has(w[i + 1]);
      return w[i + 1] === 'ơi' && KIN.includes(x) && !known.includes(` ${x} `);
    });
    if (bad) out.push(`xưng hô: câu "${l}" dùng "${bad}", phải ${pair}`);
  }
  return out;
}
