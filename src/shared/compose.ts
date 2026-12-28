// Tao bai trong khung chat (mockup mockups/tao-bai-trong-chat.html). Ban nhap nam o trinh duyet; buoc nao thieu gi do code quyet,
// AI chi doc cau khach go (Terra) va goi chuyen, goi y huong bai (Sol). Worker: src/worker/compose.ts, web: src/web/Compose.tsx.
import {walkAddress} from './address';
import {type Angle, type Answers, EMPTY_ANSWERS, GENRES, MOODS, OCC_OWN, OCC_TEXT_MAX, OCCASIONS, RELS, VOICES} from './catalog';

export type {Angle};
/** Mot huong bai AI goi y: y chinh kem the loai va cam xuc hop voi no. */
export type AngleIdea = Angle & {genre: string; mood: string};

export type Draft = Partial<Pick<Answers, 'rel' | 'relPath' | 'you' | 'me' | 'name' | 'occ' | 'occText' | 'genre' | 'mood' | 'voice'>> & {
  memories: string;
  /** Cac cau AI da hoi them ve ky niem. */
  asked: string[];
  angle?: Angle;
};
export const EMPTY_DRAFT: Draft = {memories: '', asked: []};

export const MEMORY_MIN = 20;
export const MEMORY_MAX = 1500;
/** Khach go mot lan toi da. */
export const COMPOSE_TEXT_MAX = 1000;
/** Hoi them ve ky niem toi da may cau; xin goi y huong bai toi da may lan moi bai. */
export const MAX_ASK = 2;
export const MAX_IDEAS = 3;

export type ComposeStep = 'who' | 'occ' | 'path' | 'adr' | 'name' | 'mem' | 'angle' | 'genre' | 'voice' | 'sum';
/** Bo, me, ong ba: goi bang vai la du. Nguoi khac nen hoi ten vi ten vao diep khuc. */
const BY_ROLE = new Set(['bo', 'me', 'ong_ba', 'ban_than_minh']);

/** Buoc dau tien con thieu. */
export function nextStep(d: Draft): ComposeStep {
  if (!d.rel) return 'who';
  if (!d.occ) return 'occ';
  if (!walkAddress(d.rel, d.relPath).pairs) return 'path';
  if (!d.you || !d.me) return 'adr';
  if (!d.name) return 'name';
  if (d.memories.trim().length < MEMORY_MIN) return 'mem';
  if (!d.angle) return 'angle';
  if (!d.genre) return 'genre';
  return d.voice ? 'sum' : 'voice';
}

const up = (s: string) => s[0].toUpperCase() + s.slice(1);
/** Ten dat san khi khach khong cho ten rieng: "Mẹ", "Ông bà"; cach goi mot chu ("u") thi lay ten quan he. */
export const roleName = (d: Draft) => (d.you && d.you.length > 1 ? up(d.you) : RELS[d.rel ?? '']?.split(' / ')[0] ?? 'Người ấy');

/** Dien nhung gi suy ra duoc, de khoi hoi: chi co mot cap xung ho, hoac nguoi nhan goi bang vai. */
export function settle(d: Draft): Draft {
  const pairs = d.rel ? walkAddress(d.rel, d.relPath).pairs : null;
  const out = {...d};
  if (pairs?.length === 1 && !out.you) [out.you, out.me] = pairs[0];
  if (out.you && !out.name && BY_ROLE.has(out.rel ?? '')) out.name = roleName(out);
  return out;
}

/** Nhung gi AI doc duoc tu mot cau khach go. */
export type ReadResult = {
  /** question: khach hoi chuyen khac (gia, don hang...), de tro ly ho tro tra loi. */
  intent: 'answer' | 'question' | 'unclear';
  set: Partial<Pick<Draft, 'rel' | 'relPath' | 'you' | 'me' | 'name' | 'occ' | 'occText' | 'genre' | 'mood' | 'voice'>>;
  /** Cau do co ke chuyen: ca cau them vao ky niem, giu nguyen loi khach. */
  story: boolean;
  /** Khach chon huong bai thu may (1-3), 0 la khong. */
  pick: number;
  /** Khach noi y rieng ve huong bai. */
  wish: string;
};
export const addMemory = (old: string, text: string) => [old.trim(), text.trim()].filter(Boolean).join(/[.!?…]$/.test(old.trim()) ? ' ' : '. ').slice(0, MEMORY_MAX);

/** Ghep cai AI doc duoc vao ban nhap. Doi nguoi nhan thi hoi lai xung ho va ten. */
export function applyRead(d: Draft, r: ReadResult, text: string): Draft {
  const s = r.set;
  let out: Draft = {...d};
  if (s.rel && s.rel !== d.rel) out = {...out, rel: s.rel, relPath: undefined, you: undefined, me: undefined, name: undefined};
  if (s.relPath?.length) {
    if (s.relPath.join() !== (out.relPath ?? []).join()) out = {...out, you: undefined, me: undefined};
    out.relPath = s.relPath;
  }
  if (s.you && s.me) out = {...out, you: s.you, me: s.me, ...(!s.name && BY_ROLE.has(out.rel ?? '') && {name: undefined})};
  if (s.name) out.name = s.name;
  if (s.occ) out = {...out, occ: s.occ, occText: s.occ === OCC_OWN ? s.occText : undefined};
  if (s.genre) out.genre = s.genre;
  if (s.mood) out.mood = s.mood;
  if (s.voice) out.voice = s.voice;
  if (r.story) out.memories = addMemory(d.memories, text);
  return settle(out);
}

const WORDS = /^\p{L}+(?: \p{L}+){0,3}$/u;
const word = (s: unknown, max: number) => (typeof s === 'string' ? s.normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const key = (s: unknown, m: Record<string, unknown>) => (typeof s === 'string' && Object.hasOwn(m, s) ? s : undefined);

/** Kiem cac o AI tra ve (hoac ban nhap tu trinh duyet): gia tri la thi bo. */
export function cleanFields(o: Record<string, unknown>, rel?: string): ReadResult['set'] {
  const r = key(o.rel, RELS) ?? rel;
  const path: string[] = [];
  for (const v of Array.isArray(o.relPath) ? o.relPath : []) {
    const at = r ? walkAddress(r, path).steps[path.length] : undefined;
    if (!at || typeof v !== 'string' || !at.options.includes(v)) break;
    path.push(v);
  }
  const you = word(o.you, 20);
  const me = word(o.me, 20);
  const pair = WORDS.test(you) && WORDS.test(me);
  const name = word(o.name, 40).replace(/[<>"“”\d]/g, '').trim();
  const occ = key(o.occ, OCCASIONS);
  const occText = word(o.occText, OCC_TEXT_MAX);
  return {
    ...(key(o.rel, RELS) && {rel: r}), ...(path.length && {relPath: path}), ...(pair && {you, me}), ...(name.length > 1 && {name}),
    ...(occ && {occ, ...(occ === OCC_OWN && occText && {occText})}),
    ...(key(o.genre, GENRES) && {genre: o.genre as string}), ...(key(o.mood, MOODS) && {mood: o.mood as string}), ...(key(o.voice, VOICES) && {voice: o.voice as string}),
  };
}

export const cleanAngle = (o: unknown): Angle | undefined => {
  const a = (o ?? {}) as Partial<Angle>;
  const idea = word(a.idea, 240);
  return idea ? {title: word(a.title, 60), idea} : undefined;
};

/** Ban nhap -> don hang, dung chung duong voi bang hoi. */
export const toAnswers = (d: Draft, email = ''): Answers => ({
  ...EMPTY_ANSWERS, rel: d.rel ?? '', ...(d.relPath && {relPath: d.relPath}), ...(d.you && {you: d.you, me: d.me}), name: d.name ?? '',
  occ: d.occ ?? '', ...(d.occText && {occText: d.occText}), genre: d.genre ?? '', mood: d.mood ?? EMPTY_ANSWERS.mood, voice: d.voice ?? '',
  memories: d.memories, email, ...(d.angle && {angle: d.angle}),
});

/** POST /api/support/compose */
export type ComposeAsk = {do: 'read'; draft: Draft; step: ComposeStep; text: string; ideas?: AngleIdea[]} | {do: 'story'; draft: Draft; /** Khong hoi them nua, goi y luon. */ now?: boolean; /** Ten cac huong da goi y. */ seen?: string[]; wish?: string};
export type StoryResult = {/** Mot cau noi voi khach. */ lead: string; /** Co cau hoi them thi ideas rong. */ question: string; ideas: AngleIdea[]; /** Noi dung khong lam bai duoc. */ refused?: boolean};
