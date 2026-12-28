// Tao bai hat trong khung chat (mockup mockups/tao-bai-trong-chat.html): giu ban nhap va cac tin cua luong nay trong sessionStorage,
// quyet dinh hoi gi tiep theo. Khung hoi dap (Support.tsx) ve tin va o go. AI chi duoc goi qua /api/support/compose.
import {useEffect, useRef, useState, type ReactNode} from 'react';
import {ASK_LABEL, relLabel, walkAddress} from '../shared/address';
import {genreOptions, GENRES, MOODS, OCC_OWN, occLabel, occOptions, type OrderView, relOptions, voiceOptions, VOICES, type Answers} from '../shared/catalog';
import {
  addMemory, type AngleIdea, applyRead, type ComposeStep, type Draft, EMPTY_DRAFT, MAX_IDEAS, MEMORY_MIN, nextStep, type ReadResult, roleName, settle, type StoryResult, toAnswers,
} from '../shared/compose';
import type {SupportMsg} from '../shared/support';
import type {User} from './account';
import {createOrder, getOrder} from './api';
import {askCompose, askSupport} from './supportApi';

type Pick = {label: string; set?: Partial<Draft>; /** Viec rieng, khong phai dien o. */ act?: 'skip' | 'list'};
type Ui =
  | {kind: 'picks'; picks: Pick[]; row?: boolean}
  | {kind: 'ideas'; ideas: AngleIdea[]; chosen?: string; more: boolean}
  | {kind: 'sum'; draft: Draft}
  | {kind: 'song'; orderId: string; title: string};
export type FlowItem = SupportMsg & {ui?: Ui};
type Todo = {do: 'read'; text: string; /** Cau khach da go truoc khi bam nut tao bai. */ seed?: boolean} | {do: 'story'; now?: boolean; wish?: string};
type Flow = {
  /** Email chu ban nhap; null la lam luc chua dang nhap, dang nhap xong thi thanh cua tai khoan do. */
  owner: string | null;
  active: boolean;
  draft: Draft;
  items: FlowItem[];
  /** Cac huong dang hien, cac ten da goi y, va da goi y may lan. */
  ideas: AngleIdea[]; seen: string[]; rounds: number;
  /** Dang cho khach tra loi cau hoi them ve ky niem. */
  asking: boolean;
  /** Khach dang sua ca phan ky niem. */
  rewrite: boolean;
  todo: Todo | null;
};

const KEY = 'solsongs_compose';
const KEEP = 80;
function load(): Flow | null {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Flow | null;
  } catch {
    return null;
  }
}
function save(f: Flow | null) {
  try {
    if (f) sessionStorage.setItem(KEY, JSON.stringify(f));
    else sessionStorage.removeItem(KEY);
  } catch { /* trinh duyet chan luu: van chay, chi mat khi tai lai trang */ }
}
/** Dang lam do mot bai: mo cua so Tro chuyen thi vao thang doan nay. */
export const composing = () => !!load()?.active;

export const COMPOSE_LABEL = 'Tạo bài hát cùng mình';
export const COMPOSE_STEPS = ['Người nhận', 'Kỷ niệm', 'Hướng bài', 'Giọng hát', 'Xem lại'];
const BAR: Record<ComposeStep, number> = {who: 0, occ: 0, path: 0, adr: 0, name: 0, mem: 1, angle: 2, genre: 3, voice: 3, sum: 4};

const who = (d: Draft) => (d.rel === 'ban_than_minh' ? 'chính bạn' : d.rel === 'khac' ? 'người ấy' : relLabel({rel: d.rel ?? '', relPath: d.relPath}).toLowerCase().replace(/ \/ .*/, ''));
const occ = (d: Draft) => (d.occ && !(d.occ === OCC_OWN && !d.occText) ? occLabel(d).toLowerCase().replace(/ \/ .*/, '') : '');
const lead = (d: Draft) => `Bài hát tặng ${who(d)}${occ(d) ? `, dịp ${occ(d)}` : ''}. `;

const QUICK: Pick[] = [
  {label: 'Tặng mẹ, dịp sinh nhật', set: {rel: 'me', occ: 'sinh_nhat'}},
  {label: 'Tặng vợ, kỷ niệm ngày cưới', set: {rel: 'vo', occ: 'ky_niem'}},
  {label: 'Tặng con gái, không cần dịp gì', set: {rel: 'con_gai', occ: OCC_OWN}},
  {label: 'Chọn người khác', act: 'list'},
];
const PATH_ASK = {them: 'Người ấy là ai?', self: 'Bạn là gì của người ấy?', age: `${ASK_LABEL.age.replace('…', '')} hơn hay kém tuổi?`} as const;

/** Cau hoi va nut chon cua mot buoc. */
function promptOf(step: ComposeStep, d: Draft): {text: string; ui?: Ui} {
  const picks = (p: Pick[], row = true): Ui => ({kind: 'picks', picks: p, row});
  switch (step) {
    case 'who':
      return {text: 'Bạn muốn tặng ai, nhân dịp gì? Cứ kể tự nhiên.', ui: picks(QUICK, false)};
    case 'occ':
      return {text: `Bài hát tặng ${who(d)} nhân dịp gì?`, ui: picks(occOptions.map(o => ({label: o.label, set: {occ: o.value, occText: undefined}})))};
    case 'path': {
      const at = walkAddress(d.rel!, d.relPath).steps;
      const s = at.find(x => x.value === undefined)!;
      const path = at.filter(x => x.value !== undefined).map(x => x.value!);
      return {text: PATH_ASK[s.asks], ui: picks(s.options.map(o => ({label: o, set: {relPath: [...path, o]}})))};
    }
    case 'adr': {
      const pairs = walkAddress(d.rel!, d.relPath).pairs ?? [];
      const byRole = d.rel === 'me' || d.rel === 'bo' || d.rel === 'ong_ba';
      return {
        text: `Trong bài hát, bạn xưng hô thế nào?${byRole ? ` Muốn có tên riêng thì gõ thêm, ví dụ “${pairs[0]?.[0] ?? 'mẹ'} ${d.rel === 'me' || pairs[0]?.[0] === 'bà' ? 'Hoa' : 'Hùng'}”.` : ''}`,
        ui: picks(pairs.map(([you, me, note]) => ({label: `${you === me ? you : `${you} – ${me}`}${note ? ` (${note})` : ''}`, set: {you, me}}))),
      };
    }
    case 'name':
      return {text: 'Bạn vẫn gọi người ấy là gì? Tên này sẽ có trong bài hát.', ui: picks([{label: 'Không cần tên riêng', set: {name: roleName(d)}}])};
    case 'mem':
      return {text: d.rel === 'ban_than_minh' ? 'Kể cho mình một chuyện bạn muốn giữ lại trong bài hát nhé.' : `Kể cho mình một kỷ niệm với ${who(d)} nhé. Chuyện nhỏ cũng được: một món ăn, một câu nói quen.`};
    case 'genre':
      return {text: 'Bạn thích thể loại nào?', ui: picks(genreOptions.map(o => ({label: o.label, set: {genre: o.value}})))};
    case 'voice':
      return {text: 'Bạn muốn giọng nào hát?', ui: picks(voiceOptions.map(o => ({label: o.label, set: {voice: o.value}})))};
    default:
      return {text: 'Bạn xem lại giúp mình. Cần đổi gì thì bấm Sửa.', ui: {kind: 'sum', draft: d}};
  }
}
const HINT: Record<ComposeStep, string> = {
  who: 'Tặng ai, dịp gì?', occ: 'Hoặc gõ dịp khác', path: 'Hoặc gõ câu trả lời', adr: 'Hoặc gõ cách gọi khác', name: 'Tên hoặc biệt danh', mem: 'Kể kỷ niệm của bạn',
  angle: 'Hoặc gõ ý của bạn', genre: 'Hoặc gõ thể loại', voice: 'Chọn giọng hát', sum: 'Muốn đổi gì, cứ gõ',
};

let serial = 0;
const item = (mine: boolean, text: string, ui?: Ui): FlowItem => ({id: `f${Date.now()}-${serial++}`, mine, text, at: Date.now(), ...(ui && {ui})});

export type ComposeNav = {onLogin: () => void; onForm: (a: Answers) => void; onMade: (id: string) => void};

export function useCompose(user: User | null, nav: ComposeNav, human: () => Promise<string>) {
  const [flow, setFlow] = useState<Flow | null>(load);
  const cur = useRef(flow);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  /** Loi dang hien: het luot thi chi con duong dien mau. */
  const [fail, setFail] = useState<{text: string; limit?: boolean} | null>(null);
  const alive = useRef(true);

  const put = (f: Flow | null) => {
    cur.current = f && {...f, items: f.items.slice(-KEEP)};
    save(cur.current);
    setFlow(cur.current);
  };
  const push = (f: Flow, ...xs: FlowItem[]): Flow => ({...f, items: [...f.items, ...xs]});

  /** Hoi buoc tiep theo. `before`: cau noi truoc cau hoi, cung mot bong chat. */
  const proceed = (f: Flow, before = '') => {
    const step = nextStep(f.draft);
    if (step === 'angle') {
      if (f.ideas.length) return put(push(f, item(false, `${before}Bạn thích hướng nào?`, {kind: 'ideas', ideas: f.ideas, more: f.rounds < MAX_IDEAS})));
      put(before ? push(f, item(false, before.trim())) : f);
      return void work({do: 'story'});
    }
    const p = promptOf(step, f.draft);
    put(push(f, item(false, before + p.text, p.ui)));
  };

  const fromStory = (f: Flow, r: StoryResult) => {
    if (r.refused) return put({...push(f, item(false, r.lead)), draft: {...f.draft, memories: '', asked: []}, asking: false});
    if (r.question) {
      return put({...push(f, item(false, r.question, {kind: 'picks', row: true, picks: [{label: 'Bỏ qua câu này', act: 'skip'}]})), asking: true, draft: {...f.draft, asked: [...f.draft.asked, r.question]}});
    }
    const rounds = f.rounds + 1;
    put({...push(f, item(false, r.lead, {kind: 'ideas', ideas: r.ideas, more: rounds < MAX_IDEAS})), ideas: r.ideas, seen: [...f.seen, ...r.ideas.map(x => x.title)], rounds, asking: false});
  };

  /** Khach hoi chuyen khac giua chung: tro ly ho tro tra loi, roi quay lai buoc dang do. */
  const answerOther = async (text: string): Promise<FlowItem[]> => {
    try {
      return (await askSupport(text, !!user)).messages.filter(m => !m.mine);
    } catch (e) {
      if (!(e as {limit?: boolean}).limit) throw e;
      return [item(false, 'Hôm nay mình đã hết lượt trả lời câu hỏi. Bạn hỏi tiếp vào ngày mai, còn bài hát thì mình vẫn làm được.')];
    }
  };
  const resume = (f: Flow, draft: Draft, said: FlowItem[]) => {
    const g = push({...f, draft}, ...said);
    if (!f.asking || nextStep(draft) !== 'angle') return proceed(g, 'Giờ mình làm tiếp nhé. ');
    put(push(g, item(false, `Giờ mình làm tiếp nhé. ${draft.asked.at(-1) ?? ''}`, {kind: 'picks', row: true, picks: [{label: 'Bỏ qua câu này', act: 'skip'}]})));
  };

  const fromRead = (f0: Flow, r: ReadResult, t: Extract<Todo, {do: 'read'}>) => {
    // Doi nguoi nhan: cac huong bai viet cho nguoi cu khong con dung
    const moved = !!r.set.rel && !!f0.draft.rel && r.set.rel !== f0.draft.rel;
    const f: Flow = moved ? {...f0, ideas: [], draft: {...f0.draft, angle: undefined}} : f0;
    const step = nextStep(f0.draft);
    const wasAsking = f.asking;
    const draft = applyRead(f.draft, r, t.text);
    const changed = JSON.stringify(draft) !== JSON.stringify(f.draft);
    if (step === 'angle' && f.ideas.length) {
      if (r.pick && f.ideas[r.pick - 1]) return choose(f, r.pick - 1);
      const wish = r.wish || (r.story ? '' : r.intent === 'answer' && !changed ? t.text : '');
      if (wish && f.rounds >= MAX_IDEAS) return proceed({...f, draft: {...draft, angle: {title: '', idea: wish.slice(0, 240)}, genre: draft.genre ?? f.ideas[0].genre, mood: draft.mood ?? f.ideas[0].mood}});
      if (wish || r.story) {
        put({...f, draft});
        return work({do: 'story', now: true, wish: wish || undefined});
      }
    }
    if (step === 'sum' && r.wish && f.rounds < MAX_IDEAS) {
      put({...f, draft: {...draft, angle: undefined}, ideas: []});
      return work({do: 'story', now: true, wish: r.wish});
    }
    // Dang hoi ve ky niem: cau tra loi nao co nghia cung la ky niem, ke ca khi AI khong danh dau
    if ((step === 'mem' || wasAsking) && r.intent === 'answer' && !r.story && !Object.keys(r.set).some(k => k !== 'rel')) draft.memories = addMemory(f.draft.memories, t.text);
    const g: Flow = {...f, draft, asking: false};
    if (wasAsking) {
      put(g);
      return work({do: 'story', now: draft.memories === f.draft.memories});
    }
    if (step === 'mem' && nextStep(draft) === 'mem') return put(push(g, item(false, draft.memories ? 'Bạn kể thêm một hai câu nữa nhé, càng cụ thể thì lời bài hát càng riêng.' : 'Bạn kể một chuyện nhỏ thôi cũng được: một món ăn, một câu nói, một chuyến đi cùng nhau.')));
    if (t.seed && !changed) return proceed(g, 'Mình cùng bạn làm bài hát nhé. ');
    if (JSON.stringify(draft) === JSON.stringify(f.draft)) return step === 'sum' ? put(push(g, item(false, 'Mình chưa rõ bạn muốn đổi gì. Bạn bấm Sửa ở dòng cần đổi giúp mình nhé.', {kind: 'sum', draft}))) : proceed(g, 'Mình chưa hiểu ý bạn. ');
    proceed(g, step === 'who' && draft.rel ? lead(draft) : step === 'sum' ? 'Mình đổi rồi. ' : '');
  };

  /** Goi AI. Viec dang cho nam trong ban nhap: loi mang hay tai lai trang van lam lai duoc. */
  const work = async (t: Todo) => {
    if (working.current || !cur.current) return;
    working.current = true;
    setBusy(true);
    setFail(null);
    put({...cur.current, todo: t});
    let next: (() => unknown) | null = null;
    try {
      const f = cur.current!;
      const r = t.do === 'read'
        ? await askCompose({do: 'read', draft: f.draft, step: nextStep(f.draft), text: t.text, ideas: f.ideas})
        : await askCompose({do: 'story', draft: f.draft, now: t.now, wish: t.wish, seen: f.seen});
      if (!alive.current) return;
      const g: Flow = {...cur.current!, todo: null};
      if (t.do === 'story' || 'refused' in r) next = () => fromStory(g, r as StoryResult);
      else if ((r as ReadResult).intent === 'question' && !t.seed) {
        const said = await answerOther(t.text);
        if (!alive.current) return;
        next = () => resume(g, applyRead(g.draft, r as ReadResult, t.text), said);
      }
      else next = () => fromRead(g, r as ReadResult, t);
    } catch (e) {
      if (!alive.current) return;
      const limit = !!(e as {limit?: boolean}).limit;
      setFail({text: limit ? (e as Error).message : 'Mình chưa trả lời được lúc này. Những gì bạn kể vẫn còn đây.', limit});
    } finally {
      working.current = false;
      if (alive.current) setBusy(false);
    }
    next?.();
  };

  const choose = (f: Flow, i: number) => {
    const x = f.ideas[i];
    const items = [...f.items];
    const at = items.map(m => m.ui?.kind).lastIndexOf('ideas');
    if (at >= 0) items[at] = {...items[at], ui: {...(items[at].ui as Extract<Ui, {kind: 'ideas'}>), chosen: x.title}};
    proceed({...f, items, draft: {...f.draft, angle: {title: x.title, idea: x.idea}, genre: x.genre, mood: x.mood}});
  };

  // Doi tai khoan: ban nhap cua nguoi truoc khong duoc hien cho nguoi sau
  useEffect(() => {
    const f = cur.current;
    if (!f) return;
    if (f.owner && f.owner !== user?.email) {
      setFail(null);
      put(null);
    } else if (!f.owner && user) put({...f, owner: user.email});
  }, [user?.email]);
  useEffect(() => {
    alive.current = true;
    const t = cur.current?.todo;
    if (t && (!cur.current!.owner || cur.current!.owner === user?.email)) void work(t);
    return () => {
      alive.current = false;
    };
  }, []);

  const start = (seed?: string) => {
    if (working.current) return;
    setFail(null);
    const old = cur.current;
    const f: Flow = {owner: user?.email ?? null, active: true, draft: EMPTY_DRAFT, items: old?.items ?? [], ideas: [], seen: [], rounds: 0, asking: false, rewrite: false, todo: null};
    const g = push(f, item(true, 'Tạo bài hát'));
    if (!seed) return proceed(g, 'Mình cùng bạn làm bài hát nhé. ');
    put(g);
    void work({do: 'read', text: seed, seed: true});
  };

  const pick = (p: Pick) => {
    const f = cur.current;
    if (!f || working.current) return;
    const g = push(f, item(true, p.label));
    if (p.act === 'skip') {
      put({...g, asking: false});
      return void work({do: 'story', now: true});
    }
    if (p.act === 'list') return put(push(g, item(false, 'Bạn muốn tặng ai?', {kind: 'picks', row: true, picks: relOptions.map(o => ({label: o.label, set: {rel: o.value}}))})));
    proceed({...g, draft: settle({...f.draft, ...p.set})});
  };

  /** Khach go mot cau trong luc dang tao bai. */
  const say = (text: string) => {
    const f = cur.current;
    const t = text.trim();
    if (!f || !t || working.current) return;
    const g = push(f, item(true, t));
    const step = nextStep(f.draft);
    const live = f.items.at(-1)?.ui;
    const hit = live?.kind === 'picks' && live.picks.find(p => p.label.toLowerCase() === t.toLowerCase());
    if (hit) return pick(hit);
    if (f.rewrite) {
      if (t.length < MEMORY_MIN) return put(push(g, item(false, 'Bạn kể dài hơn một chút giúp mình nhé.')));
      return proceed({...g, rewrite: false, draft: {...f.draft, memories: t}});
    }
    // Doan ke dai, khong phai cau hoi: la ky niem, khoi can AI doc
    if ((step === 'mem' || f.asking) && t.length >= 40 && !t.includes('?')) {
      const h: Flow = {...g, asking: false, draft: {...f.draft, memories: addMemory(f.draft.memories, t)}};
      if (!f.asking) return proceed(h);
      put(h);
      return void work({do: 'story'});
    }
    put(g);
    void work({do: 'read', text: t});
  };

  /** Bam Sua o bang xem lai. Tra ve chu can dien san vao o go. */
  const edit = (row: 'who' | 'adr' | 'name' | 'mem' | 'angle' | 'genre' | 'voice'): string => {
    const f = cur.current;
    if (!f || working.current) return '';
    const d = f.draft;
    if (row === 'mem') {
      put({...push(f, item(false, 'Bạn sửa lại phần kỷ niệm rồi gửi giúp mình nhé.')), rewrite: true});
      return d.memories;
    }
    const drop: Record<Exclude<typeof row, 'mem'>, (keyof Draft)[]> = {who: ['rel', 'relPath', 'you', 'me', 'name', 'occ', 'occText', 'angle'], adr: ['relPath', 'you', 'me', ...(d.name === roleName(d) ? ['name' as const] : [])], name: ['name'], angle: ['angle'], genre: ['genre'], voice: ['voice']};
    proceed({...f, rewrite: false, ...(row === 'who' && {ideas: []}), draft: {...d, ...Object.fromEntries(drop[row].map(k => [k, undefined]))}});
    return '';
  };

  const make = async () => {
    const f = cur.current;
    if (!f || working.current) return;
    if (!user) return nav.onLogin();
    working.current = true;
    setBusy(true);
    setFail(null);
    try {
      const {id} = await createOrder(toAnswers(f.draft, user.email), await human());
      nav.onMade(id);
      const g = push({...cur.current!, active: false}, item(true, 'Tạo bài hát'), item(false, 'Mình bắt đầu làm bài rồi. Bạn đóng cửa sổ cũng được, xong sẽ có email báo.', {kind: 'song', orderId: id, title: f.draft.angle?.title || 'Bài hát mới'}));
      if (alive.current) put({...g, draft: EMPTY_DRAFT, ideas: [], seen: []});
      else save({...g, draft: EMPTY_DRAFT, ideas: [], seen: []});
    } catch (e) {
      if (alive.current) setFail({text: e instanceof Error ? e.message : String(e)});
    } finally {
      working.current = false;
      if (alive.current) setBusy(false);
    }
  };

  const step = flow ? nextStep(flow.draft) : 'who';
  const story = flow?.rewrite || flow?.asking || step === 'mem';
  return {
    active: !!flow?.active, items: flow?.items ?? [], busy, fail,
    bar: story ? 1 : BAR[step], hint: flow?.asking ? 'Kể thêm một chút' : HINT[story ? 'mem' : step], long: story, rewriting: !!flow?.rewrite,
    start, pick, say, edit, make,
    choose: (i: number) => {
      const f = cur.current;
      if (f && !working.current) choose(push(f, item(true, f.ideas[i].title)), i);
    },
    more: () => {
      if (!cur.current || working.current) return;
      put(push(cur.current, item(true, 'Gợi ý hướng khác')));
      void work({do: 'story', now: true});
    },
    retry: () => {
      const t = cur.current?.todo;
      if (t) void work(t);
      else void make();
    },
    /** Cau hoi ho tro sau khi da tao bai: noi vao cuoi doan nay cho dung thu tu. */
    append: (...m: SupportMsg[]) => cur.current && put(push(cur.current, ...m)),
    toForm: () => {
      const d = cur.current!.draft;
      put({...cur.current!, active: false, todo: null});
      nav.onForm(toAnswers(d, user?.email));
    },
  };
}
export type ComposeFlow = ReturnType<typeof useCompose>;

// ── Ve ──
export const ComposeBar = ({at}: {at: number}) => (
  <div className="mk-bar">
    <div className="seg" aria-hidden="true">{COMPOSE_STEPS.map((s, i) => <i key={s} className={i <= at ? 'on' : ''} />)}</div>
    <span>{at + 1}/{COMPOSE_STEPS.length} · {COMPOSE_STEPS[at]}</span>
  </div>
);

export const ComposePicks = ({m, flow}: {m: FlowItem; flow: ComposeFlow}) =>
  m.ui?.kind === 'picks' ? (
    <div className={m.ui.row ? 'sug row' : 'sug'}>
      {m.ui.picks.map(p => <button key={p.label} type="button" onClick={() => flow.pick(p)}>{p.label}</button>)}
    </div>
  ) : null;

/** The trong bong chat. `live`: tin cuoi cung, con bam duoc. */
export function ComposeUi({m, live, signedIn, flow, onEdit, onOpen}: {m: FlowItem; live: boolean; signedIn: boolean; flow: ComposeFlow; onEdit: (text: string) => void; onOpen: (id: string) => void}): ReactNode {
  const ui = m.ui;
  if (ui?.kind === 'ideas') {
    return (
      <>
        <div className="dirs">
          {ui.ideas.map((x, i) => (
            <button key={x.title} type="button" disabled={!live} className={ui.chosen === x.title ? 'sel' : undefined} onClick={() => flow.choose(i)}>
              <b>{x.title}</b>
              <span>{x.idea}</span>
              <small>{GENRES[x.genre]?.[0]} · {MOODS[x.mood]?.[0]}</small>
            </button>
          ))}
        </div>
        {live && ui.more && <div className="acts"><button className="btn ghost sm" type="button" onClick={flow.more}>Gợi ý hướng khác</button></div>}
      </>
    );
  }
  if (ui?.kind === 'sum') {
    const d = ui.draft;
    const rows: [Parameters<ComposeFlow['edit']>[0], string, string][] = [
      ['who', 'Tặng', [who(d), occ(d)].filter(Boolean).join(', ')],
      ['adr', 'Xưng hô', d.you === d.me ? d.you! : `${d.you} – ${d.me}`],
      ['name', 'Tên gọi', d.name!],
      ['mem', 'Kỷ niệm', d.memories],
      ['angle', 'Hướng bài', d.angle!.idea],
      ['genre', 'Thể loại', [GENRES[d.genre!]?.[0], d.mood && MOODS[d.mood]?.[0].toLowerCase()].filter(Boolean).join(', ')],
      ['voice', 'Giọng hát', VOICES[d.voice!]],
    ];
    return (
      <>
        <div className="dc sumc">
          <div className="k">BÀI HÁT CỦA BẠN</div>
          <h5>{d.angle!.title || `Tặng ${d.name}`}</h5>
          <dl>
            {rows.map(([k, label, v]) => (
              <div key={k}>
                <dt>{label}</dt>
                <dd>{v}</dd>
                {live && <button type="button" aria-label={`Sửa ${label.toLowerCase()}`} onClick={() => onEdit(flow.edit(k))}>Sửa</button>}
              </div>
            ))}
          </dl>
        </div>
        {live && (
          <>
            <div className="acts"><button className="btn primary sm" type="button" onClick={() => void flow.make()}>{signedIn ? 'Tạo bài hát' : 'Đăng nhập để tạo bài'}</button></div>
            <p className="sub">Nghe thử miễn phí 40 giây, ưng thì mới mua.</p>
          </>
        )}
      </>
    );
  }
  return ui?.kind === 'song' ? <SongCard id={ui.orderId} title={ui.title} onOpen={() => onOpen(ui.orderId)} /> : null;
}

const POLL_MS = 4000;
/** Bai dang lam: hoi tien do, xong thi nghe thu ngay trong chat. */
function SongCard({id, title, onOpen}: {id: string; title: string; onOpen: () => void}) {
  const [o, setO] = useState<OrderView | null>(null);
  const [gone, setGone] = useState(false);
  const [playing, setPlaying] = useState<number | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    let stop = false;
    let timer = 0;
    const tick = async () => {
      try {
        const v = await getOrder(id);
        if (stop) return;
        setO(v);
        if (v.status !== 'running') return;
      } catch (e) {
        // 403/404: bai da xoa hoac cua tai khoan khac. Loi mang thi hoi lai.
        if (e instanceof Error && e.message.startsWith('ORDER_')) return stop || setGone(true);
      }
      if (!stop) timer = window.setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      stop = true;
      window.clearTimeout(timer);
      audio.current?.pause();
    };
  }, [id]);

  const play = (i: number, url: string) => {
    audio.current?.pause();
    if (playing === i) return setPlaying(null);
    const a = new Audio(url);
    audio.current = a;
    a.onended = () => setPlaying(null);
    setPlaying(i);
    a.play().catch(() => audio.current === a && setPlaying(null));
  };
  const at = !o ? 0 : o.stage === 'brief' ? 0 : o.stage === 'lyricist' || o.stage === 'critic' ? 1 : 2;
  const ready = o?.status === 'ready';
  const failed = o?.status === 'failed';
  return (
    <>
      <div className="dc" aria-live="polite">
        <div className="k">BÀI HÁT</div>
        <h5>{o?.title || title}</h5>
        {ready ? o.takes.map((t, i) => {
          const url = t.previewUrl || t.audioUrl;
          return url && (
            <button key={i} className="tk" type="button" aria-label={`${playing === i ? 'Dừng' : 'Nghe thử'} bản ${i + 1}`} onClick={() => play(i, url)}>
              <i aria-hidden="true">{playing === i ? '❚❚' : '▶'}</i>
              <span>Bản {i + 1}</span>
              <small>Nghe thử</small>
            </button>
          );
        }) : gone ? <span className="pst off">Không mở được bài này</span> : failed ? <span className="pst bad">Chưa tạo được, bạn không mất tiền</span> : (
          <>
            <ul className="wk">{['Đọc câu chuyện', 'Viết lời', 'Thu âm 2 bản'].map((s, i) => <li key={s} className={i < at ? 'ok' : i === at ? 'now' : undefined}>{s}</li>)}</ul>
            <span className="pst wip">Thường mất 1–3 phút</span>
          </>
        )}
      </div>
      {ready && <p className="sub">Bài hát xong rồi. Mình làm 2 bản cho bạn chọn, bạn nghe thử nhé.</p>}
      {!gone && (ready || failed) && <div className="acts"><button className="btn primary sm" type="button" onClick={onOpen}>{failed ? 'Mở để tạo lại' : 'Mở bài hát'}</button></div>}
    </>
  );
}
