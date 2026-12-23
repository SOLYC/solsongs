// Xung ho theo quan he (mockup mockups/xung-ho.html): hoi them cho chua ro (ai lon, ai nho, nguoi hat la ai),
// roi chon cap "goi nguoi nhan – nguoi hat xung". Dung chung cho bang hoi va worker.
import {PRON, RELS, type Answers} from './catalog';

/** [goi nguoi nhan, nguoi hat xung, ghi chu] */
export type Pair = [string, string, string?];
/** `asks` 'them': dang hoi nguoi nhan la ai; 'self': nguoi hat la ai; 'age': nguoi nhan hon/kem tuoi. */
export type AddressNode = Pair[] | {asks: 'them' | 'self' | 'age'; by: Record<string, AddressNode>};

export const ASK_LABEL = {them: 'Người ấy là…', self: 'Bạn là…', age: 'So với bạn, người ấy…'} as const;

const PARENTS: AddressNode = {
  asks: 'self',
  by: {
    'Bố / Ba': [['con', 'bố'], ['con', 'ba'], ['con', 'cha']],
    'Mẹ / Má': [['con', 'mẹ'], ['con', 'má']],
    'Cả bố và mẹ': [['con', 'bố mẹ'], ['con', 'ba má'], ['con', 'ba mẹ']],
  },
};
const ELDERS = ['Ông', 'Bà', 'Bác', 'Chú', 'Cô', 'Dì', 'Cậu', 'Mợ', 'Thím', 'Dượng'];

export const ADDRESS: Record<string, AddressNode> = {
  chong: [['anh', 'em'], ['mình', 'em'], ['ông xã', 'em'], ['em', 'chị', 'chồng kém tuổi']],
  vo: [['em', 'anh'], ['mình', 'anh'], ['bà xã', 'anh'], ['chị', 'em', 'vợ hơn tuổi']],
  nguoi_yeu_nu: [['em', 'anh'], ['chị', 'em', 'bạn gái hơn tuổi'], ['em', 'chị'], ['cậu', 'tớ']],
  nguoi_yeu_nam: [['anh', 'em'], ['em', 'chị', 'bạn trai kém tuổi'], ['em', 'anh'], ['cậu', 'tớ']],
  con_trai: PARENTS,
  con_gai: PARENTS,
  bo: [['bố', 'con'], ['ba', 'con'], ['cha', 'con'], ['tía', 'con']],
  me: [['mẹ', 'con'], ['má', 'con'], ['u', 'con'], ['mạ', 'con']],
  ong_ba: {
    asks: 'them',
    by: {
      'Ông': [['ông', 'cháu'], ['ông', 'con'], ['nội', 'con'], ['ngoại', 'con']],
      'Bà': [['bà', 'cháu'], ['bà', 'con'], ['nội', 'con'], ['ngoại', 'con']],
      'Cả ông và bà': [['ông bà', 'cháu'], ['ông bà', 'con']],
    },
  },
  chau: {asks: 'self', by: Object.fromEntries(ELDERS.map(e => [e, [['cháu', e.toLowerCase()], ['con', e.toLowerCase()]] as Pair[]]))},
  anh_chi_em: {
    asks: 'them',
    by: {
      'Anh trai': [['anh', 'em']],
      'Chị gái': [['chị', 'em']],
      'Em trai': {asks: 'self', by: {
        'Anh': [['em', 'anh'], ['chú', 'anh', 'anh em lớn tuổi']],
        'Chị': [['em', 'chị'], ['cậu', 'chị', 'chị em lớn tuổi']],
      }},
      'Em gái': {asks: 'self', by: {'Anh': [['em', 'anh'], ['cô', 'anh', 'anh em lớn tuổi']], 'Chị': [['em', 'chị']]}},
    },
  },
  ban_than: [['cậu', 'tớ'], ['bạn', 'mình'], ['mày', 'tao'], ['ông', 'tôi'], ['bà', 'tôi']],
  thay_co: {
    asks: 'them',
    by: {
      'Thầy': [['thầy', 'em'], ['thầy', 'con']],
      'Cô': [['cô', 'em'], ['cô', 'con']],
      'Cả thầy và cô': [['thầy cô', 'em'], ['thầy cô', 'con'], ['thầy cô', 'chúng em']],
    },
  },
  ban_than_minh: [['mình', 'mình'], ['tôi', 'tôi'], ['cậu', 'tớ', 'nói với mình ngày xưa']],
  khac: {
    asks: 'age',
    by: {
      'Hơn tuổi': [['anh', 'em'], ['chị', 'em'], ['cô', 'cháu'], ['chú', 'cháu'], ['bác', 'cháu']],
      'Bằng tuổi': [['bạn', 'mình'], ['cậu', 'tớ']],
      'Kém tuổi': [['em', 'anh'], ['em', 'chị'], ['cháu', 'cô'], ['cháu', 'chú'], ['cháu', 'bác']],
    },
  },
};

export type AddressStep = {asks: keyof typeof ASK_LABEL; options: string[]; value?: string};

/** Di theo cac cau da tra loi. `pairs` chi co khi da hoi du. */
export function walkAddress(rel: string, path: string[] = []): {steps: AddressStep[]; pairs: Pair[] | null} {
  const steps: AddressStep[] = [];
  let node: AddressNode | undefined = Object.hasOwn(ADDRESS, rel) ? ADDRESS[rel] : undefined;
  for (let i = 0; node && !Array.isArray(node); i++) {
    const value: string | undefined = path[i] !== undefined && Object.hasOwn(node.by, path[i]) ? path[i] : undefined;
    steps.push({asks: node.asks, options: Object.keys(node.by), value});
    node = value === undefined ? undefined : node.by[value];
  }
  return {steps, pairs: node ?? null};
}

/** Chon quan he / tra loi them: dien san cap xung ho thuong gap nhat. */
export function pickAddress(rel: string, path: string[] = []): Pick<Answers, 'rel' | 'relPath' | 'you' | 'me'> {
  const [you, me] = walkAddress(rel, path).pairs?.[0] ?? ['', ''];
  return {rel, relPath: path, you, me};
}

const WORD = /^\p{L}+(?: \p{L}+){0,3}$/u;
const tidy = (s: unknown) => (typeof s === 'string' ? s.normalize('NFC').trim().replace(/\s+/g, ' ') : '');

/** Don gui tu trang web cu khong co you/me: cho qua, dung cap mac dinh cu. */
export function addressError(a: Partial<Answers>): string | null {
  if (a.you === undefined && a.me === undefined) return null;
  if (a.relPath !== undefined && !(Array.isArray(a.relPath) && a.relPath.every(x => typeof x === 'string'))) return 'Chọn người nhận.';
  if (!walkAddress(a.rel ?? '', a.relPath).pairs) return 'Cho biết rõ quan hệ của bạn với người nhận.';
  return [a.you, a.me].every(x => tidy(x).length <= 20 && WORD.test(tidy(x))) ? null : 'Chọn cách xưng hô trong bài hát.';
}

/** Cap xung ho cua don: khach chon, hoac mac dinh cu cho don truoc khi co lua chon nay. */
export function addressOf(a: Pick<Answers, 'rel' | 'you' | 'me'>): [string, string] {
  const you = tidy(a.you);
  const me = tidy(a.me);
  return you && me ? [you, me] : PRON[a.rel] ?? PRON.khac;
}

/** Ten quan he cu the nhat khach da chon: "Em trai" thay cho "Anh / Chị / Em". */
export function relLabel(a: Pick<Answers, 'rel' | 'relPath'>): string {
  return walkAddress(a.rel, a.relPath).steps.find(s => s.asks === 'them' && s.value && !s.value.startsWith('Cả'))?.value ?? RELS[a.rel] ?? '';
}
