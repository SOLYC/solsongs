// MV ke chuyen theo workflow CAM V1.1 (ref/CAM_CREATIVE_AI_MV_PIPELINE_V1_1), chay het tren RunningHub:
//   timing  : Whisper (OpenAI) nghe ban thu + can vao loi -> moc tung cau -> chia beat (moi cau 1 beat, nhac dao rieng)
//   script  : GPT viet truc chuyen, gom beat thanh SQ 5-15s, asset toi thieu (chr/loc/prop) va ShotSpec tung SQ
//   sheets  : Seedream 5.5 ve character master (3 khung), location plate, prop master theo template CAM
//   frames  : Seedream 5.5 ve 1 keyframe moi SQ (de khach duyet, va lam anh tham chieu khi quay)
//   review  : dung lai cho khach duyet storyboard. Chua ton tien video.
//   clips   : Seedance 2.5 multimodal (omni reference) quay tung SQ tu keyframe + cac master, khong tieng; do phan giai theo muc MV
// Ghep video tren trinh duyet, cat thang. Chua lam so voi CAM: chon take, tao lai tung SQ, ghep server (Creatomate).
import {RELS, type Answers, type LyricSection} from '../shared/catalog';
import {clipCostUsd, renderSeconds, MV_TIERS, type MvRatio, type MvScene, type MvTier, type MvView} from '../shared/mv';
import {alignLyrics, estimateLines, planShots, type LyricLine} from './align';
import {checkGroups, greedyGroups} from './sq';
import {transcribeWords} from './openai';
import {getRow as getOrder, type Brief, type Env} from './pipeline';
import {MV_STORY_SYSTEM, mvStoryUser} from './prompts';
import {
  BALANCE_MESSAGE, chatText, costOf, isBalanceError, isFailure, isSuccess, keepRaw, outputsOf, queryTask, rethrowBalance, RhError,
  submitSeedance25, submitSeedream, uploadMedia,
  type RhResult,
} from './runninghub';

const DIRECTOR_MODEL = 'openai/gpt-6.1-sol';
const MAX_INFLIGHT = 8;
const MAX_TRIES = 2;
const MAX_CHARACTERS = 4;
const MAX_LOCATIONS = 4;
const MAX_PROPS = 2;
/** Link RunningHub song 24h: qua 20h thi upload lai tu KV truoc khi dung lam tham chieu. */
const RH_URL_FRESH_MS = 20 * 3600_000;
const SILENT = 'NO MUSIC. No score, no soundtrack, no melody.';

export type StoryStage = 'timing' | 'script' | 'sheets' | 'frames' | 'review' | 'clips';
export const STORY_ACTIVE: StoryStage[] = ['timing', 'script', 'sheets', 'frames', 'clips'];

/** Anh master dang/da ve tren RunningHub. `key` la khoa KV khi da tai ve, `rhAt` luc lay link. */
type Sheet = {task?: string | null; url?: string | null; key?: string | null; rhAt?: number; tries: number};
type Character = Sheet & {id: string; name: string; look: string; wardrobe: string};
type Location = Sheet & {id: string; description: string; light: string};
type Prop = Sheet & {id: string; description: string};

export type Story = {
  /** Muc MV khach chon: quyet dinh do phan giai video. */
  tier: MvTier;
  timing: 'measured' | 'estimated';
  timingNote?: string;
  logline?: string;
  finalImage?: string;
  spine?: string[];
  style?: string;
  characters: Character[];
  locations: Location[];
  props?: Prop[];
  /** Anh khach da upload len RunningHub (song 24h), dung cho character master chr_01. */
  photoUrls: string[];
  scriptTries?: number;
  scriptError?: string;
};

type Beat = {from: number; to: number; action: string};

/** 1 SQ cua CAM. Giu kieu MvScene de giao dien va trinh ghep video dung lai. */
export type StoryScene = MvScene & {
  measured: boolean;
  sqId?: string;
  function?: string;
  chr: string[];
  loc: string | null;
  props?: string[];
  keyframe?: string;
  intent?: string;
  blocking?: string;
  camera?: string;
  timing?: Beat[];
  startState?: string;
  endState?: string;
  transition?: string;
  imgTask?: string | null;
  clipTask?: string | null;
  rhImage?: string | null;
  rhAt?: number;
  tries: number;
  clipTries: number;
  /** Ly do SQ bi thanh anh tinh (loi tu RunningHub khi quay). */
  clipError?: string;
};

/** Phan cua 1 dong mvs ma pipeline nay can. */
export type StoryRow = {
  id: string;
  order_id: string;
  ratio: MvRatio;
  take: number;
  duration: number;
  photos: number;
  stage: string;
  scenes: string;
  story: string | null;
  cost_usd: number;
  llm_tokens: number;
};

/** Ham luu/mo khoa/tai file do mv.ts cung cap (tranh import vong). */
export type StoryCtx = {
  save: (f: Record<string, unknown>) => Promise<void>;
  unlock: () => Promise<void>;
  putUrl: (key: string, url: string, fallbackType: string) => Promise<void>;
};

const size = (r: MvRatio) => (r === '9:16' ? {width: 720, height: 1280} : {width: 1280, height: 720});
const img = (id: string, name: string) => `/api/media/mvimg/${id}/${name}`;
const frameWord = (r: MvRatio) => (r === '9:16' ? 'Vertical 9:16' : 'Horizontal 16:9');

/** Khoi tao luc tao MV: upload anh khach len RunningHub de lam tham chieu (luat cua RunningHub: khong gui base64). */
export async function initStory(env: Env, photos: {bytes: ArrayBuffer; type: string}[], tier: MvTier): Promise<Story> {
  const photoUrls: string[] = [];
  for (const [i, p] of photos.entries()) photoUrls.push(await uploadMedia(env.RUNNINGHUB_API_KEY, p.bytes, p.type, `photo${i}.jpg`));
  return {tier, timing: 'estimated', characters: [], locations: [], props: [], photoUrls};
}

const tierOf = (story: Story | null) => MV_TIERS[story?.tier ?? 'pro'];

const SCRIPT_TRIES = 3;

export async function advanceStory(env: Env, row: StoryRow, ctx: StoryCtx) {
  if (row.stage === 'timing') return stepTiming(env, row, ctx);
  if (row.stage === 'script') {
    // LLM hay loi tam thoi (524, JSON cut): thu lai toi da 3 lan roi moi bao hong
    try {
      return await stepScript(env, row, ctx);
    } catch (e) {
      if (isBalanceError(e)) throw new Error(BALANCE_MESSAGE);
      const story: Story = JSON.parse(row.story!);
      story.scriptTries = (story.scriptTries ?? 0) + 1;
      story.scriptError = e instanceof Error ? e.message : String(e);
      if (story.scriptTries >= SCRIPT_TRIES) throw new Error(`Viết kịch bản lỗi ${SCRIPT_TRIES} lần: ${story.scriptError}`);
      await ctx.save({story: JSON.stringify(story)});
      return;
    }
  }
  if (row.stage === 'sheets') return stepSheets(env, row, ctx);
  if (row.stage === 'frames') return stepFrames(env, row, ctx);
  if (row.stage === 'clips') return stepClips(env, row, ctx);
}

// ── 1. Moc loi va chia beat ─────────────────────────────────────────────────
async function stepTiming(env: Env, row: StoryRow, ctx: StoryCtx) {
  const order = (await getOrder(env, row.order_id))!;
  const sections: LyricSection[] = JSON.parse(order.lyrics!).sections;
  const lines: LyricLine[] = sections.flatMap(s => s.lines.map(text => ({section: s.name, text, chorus: s.kind === 'chorus'})));
  const story: Story = JSON.parse(row.story!);

  let timed = null;
  if (env.OPENAI_API_KEY) {
    try {
      const {value, metadata} = await env.BLOBS.getWithMetadata<{contentType?: string}>(`audio/${row.order_id}/${row.take}`, 'arrayBuffer');
      if (!value) throw new Error('không tìm thấy file nhạc');
      const words = await transcribeWords(env.OPENAI_API_KEY, value, metadata?.contentType ?? 'audio/mpeg', lines.map(l => l.text).join('\n'));
      timed = alignLyrics(lines, words, row.duration);
      if (!timed) story.timingNote = 'Whisper nghe không khớp lời, dùng mốc ước lượng';
    } catch (e) {
      story.timingNote = `Không đo được mốc lời: ${e instanceof Error ? e.message : String(e)}`;
    }
  } else story.timingNote = 'Chưa có OPENAI_API_KEY, dùng mốc ước lượng';
  story.timing = timed ? 'measured' : 'estimated';
  const used = timed ?? estimateLines(lines, row.duration);
  const measuredText = new Set(used.filter(l => l.measured).map(l => `${l.start}|${l.text}`));

  // Beat: moi cau 1 beat, nhac dao dai thanh beat rieng. Buoc script gom beat thanh SQ.
  const beats: StoryScene[] = planShots(used, row.duration).map((s, idx) => ({
    idx, start: s.start, end: s.end, section: s.section, lines: s.lines, lineTimes: s.lineTimes,
    kind: 'clip', clipSec: 0, imageUrl: null, clipUrl: null, status: 'pending',
    measured: s.lineTimes.every(([a], k) => measuredText.has(`${a}|${s.lines[k]}`)),
    chr: [], loc: null, tries: 0, clipTries: 0,
  }));
  await ctx.save({stage: 'script', scenes: JSON.stringify(beats), story: JSON.stringify(story)});
}

// ── 2. Kich ban + SQ + asset toi thieu ──────────────────────────────────────
function parseJson(text: string): any {
  const start = text.indexOf('{');
  if (start < 0) throw new Error('AI không trả JSON');
  let body = text.slice(start).replace(/```\s*$/, '');
  for (let i = 0; i < 8; i++) {
    try {
      return JSON.parse(body);
    } catch {
      const end = body.lastIndexOf('}', body.length - 2);
      if (end < 0) break;
      body = body.slice(0, end + 1);
    }
  }
  throw new Error('JSON kịch bản MV không hợp lệ');
}

const clip = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);

/** Cat van ban dai o cuoi cau gan nhat (de logline khong bi cut giua chu). */
function sentences(v: unknown, n: number) {
  const s = String(v ?? '').trim();
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '));
  return end > n * 0.4 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

/** Nhip hanh dong cua SQ: lien tuc tu 0 toi het SQ. AI viet theo do dai SQ; lech thi co gian cho vua. */
function fitBeats(raw: unknown, len: number, fallback: string): Beat[] {
  const items = (Array.isArray(raw) ? raw : [])
    .map((b: any) => ({from: Number(b?.from), to: Number(b?.to), action: clip(b?.action, 200)}))
    .filter(b => Number.isFinite(b.from) && Number.isFinite(b.to) && b.to > b.from && b.action)
    .slice(0, 4);
  if (!items.length) return [{from: 0, to: len, action: fallback}];
  const end = items[items.length - 1].to;
  const k = end > 0 ? len / end : 1;
  let t = 0;
  return items.map((b, i) => {
    const to = i === items.length - 1 ? len : Math.round(b.to * k * 10) / 10;
    const r = {from: t, to, action: b.action};
    t = to;
    return r;
  });
}

async function stepScript(env: Env, row: StoryRow, ctx: StoryCtx) {
  const order = (await getOrder(env, row.order_id))!;
  const brief: Brief = JSON.parse(order.brief);
  const answers: Answers = JSON.parse(order.answers);
  const beats: StoryScene[] = JSON.parse(row.scenes);
  const story: Story = JSON.parse(row.story!);
  const out = await chatText(env.RUNNINGHUB_API_KEY, {
    model: DIRECTOR_MODEL,
    system: MV_STORY_SYSTEM,
    user: mvStoryUser({
      relation: RELS[answers.rel] ?? 'người thân',
      brief,
      title: order.title ?? `Bài hát cho ${brief.name}`,
      ratio: row.ratio,
      photos: story.photoUrls.length,
      beats: beats.map(s => ({idx: s.idx, start: s.start, end: s.end, section: s.section, lines: s.lines, measured: s.measured})),
    }),
    maxTokens: 16000,
  });
  const plan = parseJson(out.text);

  const ids = (prefix: string, i: number) => `${prefix}_${String(i + 1).padStart(2, '0')}`;
  const characters: Character[] = (Array.isArray(plan.characters) ? plan.characters : []).slice(0, MAX_CHARACTERS).map((c: any, i: number) => ({
    id: i === 0 ? 'chr_01' : clip(c.id, 12).toLowerCase() || ids('chr', i),
    name: clip(c.name, 40) || (i === 0 ? brief.name : `Nhân vật ${i + 1}`),
    look: clip(c.look, 400),
    wardrobe: clip(c.wardrobe, 200),
    tries: 0,
  }));
  if (!characters.length) characters.push({id: 'chr_01', name: brief.name, look: 'an ordinary Vietnamese person', wardrobe: 'simple everyday clothes', tries: 0});
  const locations: Location[] = (Array.isArray(plan.locations) ? plan.locations : []).slice(0, MAX_LOCATIONS).map((l: any, i: number) => ({
    id: clip(l.id, 12).toLowerCase() || ids('loc', i),
    description: clip(l.description, 500),
    light: clip(l.light, 160),
    tries: 0,
  }));
  if (!locations.length) locations.push({id: 'loc_01', description: 'a warm Vietnamese family home, wooden furniture, plants by the window', light: 'soft morning light from the window', tries: 0});
  const props: Prop[] = (Array.isArray(plan.props) ? plan.props : []).slice(0, MAX_PROPS).map((p: any, i: number) => ({
    id: clip(p.id, 12).toLowerCase() || ids('prop', i),
    description: clip(p.description, 300),
    tries: 0,
  })).filter((p: Prop) => p.description);

  // Nhom beat thanh SQ: dung nhom cua AI neu hop le, khong thi gom tu dong
  const rawSqs: any[] = Array.isArray(plan.sqs) ? plan.sqs : [];
  const aiGroups = rawSqs.map(s => [Number(s?.beats?.[0]), Number(s?.beats?.[1])] as [number, number]);
  const groupsOk = checkGroups(aiGroups, beats);
  const groups = groupsOk ? aiGroups : greedyGroups(beats);
  const chrIds = new Set(characters.map(c => c.id));
  const propIds = new Set(props.map(p => p.id));

  const sqs: StoryScene[] = groups.map(([a, b], idx) => {
    const p = groupsOk ? rawSqs[idx] : (rawSqs.find(s => Number(s?.beats?.[0]) <= a && Number(s?.beats?.[1]) >= a) ?? {});
    const part = beats.slice(a, b + 1);
    const start = part[0].start;
    const end = part[part.length - 1].end;
    const lines = part.flatMap(x => x.lines);
    const lyric = lines.join(' / ');
    const action = clip(p.action, 240) || lyric || part[0].section;
    return {
      idx, start, end,
      section: clip(p.section, 40) || part.find(x => x.lines.length)?.section || part[0].section,
      lines, lineTimes: part.flatMap(x => x.lineTimes ?? []),
      kind: 'clip', clipSec: renderSeconds(end - start), imageUrl: null, clipUrl: null, status: 'pending',
      measured: part.every(x => x.measured),
      sqId: `SQ_${String(idx + 1).padStart(3, '0')}`,
      function: clip(p.function, 80),
      action,
      chr: (Array.isArray(p.chr) ? p.chr : []).map((c: unknown) => String(c).toLowerCase()).filter((c: string) => chrIds.has(c)),
      loc: locations.some(l => l.id === String(p.loc).toLowerCase()) ? String(p.loc).toLowerCase() : locations[0].id,
      props: (Array.isArray(p.props) ? p.props : []).map((c: unknown) => String(c).toLowerCase()).filter((c: string) => propIds.has(c)),
      keyframe: clip(p.keyframe, 900) || `${characters[0].look} in the location, a quiet moment that carries: ${lyric || part[0].section}. Medium shot, eye level.`,
      intent: clip(p.intent, 300),
      blocking: clip(p.blocking, 500),
      camera: clip(p.camera, 400) || 'Medium shot, 35mm, f/2.8, eye level, slow push-in to feel closer to the character.',
      timing: fitBeats(p.timing, Math.round((end - start) * 10) / 10, clip(p.action, 200) || 'The character moves naturally through the moment.'),
      startState: clip(p.start_state, 300),
      endState: clip(p.end_state, 300),
      transition: clip(p.transition, 200),
      tries: 0, clipTries: 0,
    };
  });

  Object.assign(story, {
    logline: sentences(plan.logline, 320),
    finalImage: sentences(plan.final_image, 240),
    spine: (Array.isArray(plan.spine) ? plan.spine : []).slice(0, 5).map((x: unknown) => clip(x, 120)),
    style: clip(plan.style, 300) || 'photoreal, warm natural light, cinematic, natural skin, subtle film grain',
    characters,
    locations,
    props,
    ...(groupsOk ? {} : {timingNote: [story.timingNote, 'Chia SQ tự động vì AI chia không hợp lệ'].filter(Boolean).join('. ')}),
  });
  await ctx.save({
    stage: 'sheets',
    scenes: JSON.stringify(sqs),
    story: JSON.stringify(story),
    llm_tokens: row.llm_tokens + out.usage.input + out.usage.output,
  });
}

// ── 3. Asset master: nhan vat, boi canh, dao cu (template Seedream 5.5 cua CAM) ──
function characterPrompt(c: Character, style: string, hasPhoto: boolean) {
  return (
    `CHARACTER MASTER ${c.id}. ` +
    (hasPhoto ? `REFERENCE ROLES: the attached photo(s) are the approved client identity reference for ${c.name}; preserve that face, age and hair exactly. ` : 'NO IMAGE REFERENCE ATTACHED. ') +
    `TASK: one production master character sheet of the single character ${c.name}: ${c.look} Wearing ${c.wardrobe}. ` +
    `COMPOSITION: one 16:9 horizontal image, exactly three adjacent photographic panels left to right: ` +
    `LEFT (about 36% width) cinematic facial close-up, head and hair fully readable; CENTER full-body front view, feet visible; ` +
    `RIGHT full-body back three-quarter view, feet visible, same proportions and garment. Neutral soft light-grey seamless studio in all panels. ` +
    `PRESERVE identity, facial geometry, hair, body proportions and wardrobe identical in every panel. ` +
    `LIGHTING: soft neutral daylight, natural skin texture, realistic fabric. ${style}. ` +
    `DO NOT: no extra people, no duplicates beyond the three views, no text, names, labels, logos, watermarks or panel borders, no props, no scenery.`
  );
}

function locationPrompt(l: Location, style: string, ratio: MvRatio) {
  return (
    `LOCATION CLEAN PLATE. TASK: one photorealistic environment plate of ${l.description}. Light: ${l.light}. ` +
    `${frameWord(ratio)} full frame, coherent perspective, continuous floor and wall geometry, believable pathways for characters added later. ` +
    `Motivated natural or practical light, credible depth, grounded shadows, realistic materials. ${style}. ` +
    `DO NOT: NO PEOPLE, no silhouettes, no human reflections, no invented signage, text, logos or extra rooms.`
  );
}

function propPrompt(p: Prop, style: string) {
  return (
    `STORY PROP MASTER. TASK: the story prop ${p.description}. One object at readable scale on a neutral seamless background, ` +
    `front three-quarter view, physically coherent construction, true material response, sharp silhouette, accurate shadow. ${style}. ` +
    `16:9 clean prop master. DO NOT: no people, no text, no logos, no extra objects.`
  );
}

/** Hoi 1 task anh; tra url neu xong, null neu dang chay, 'failed' neu loi. */
async function pollImage(env: Env, task: string): Promise<{url: string; mime: string; res: RhResult} | null | 'failed'> {
  const res = await queryTask(env.RUNNINGHUB_API_KEY, task);
  await keepRaw(env.BLOBS, res);
  if (isFailure(res.status)) return 'failed';
  if (!isSuccess(res.status)) return null;
  const [o] = outputsOf(res, 'image');
  return o ? {...o, res} : 'failed';
}

async function stepSheets(env: Env, row: StoryRow, ctx: StoryCtx) {
  const story: Story = JSON.parse(row.story!);
  story.props ??= [];
  const key = env.RUNNINGHUB_API_KEY;
  const style = story.style!;
  let cost = row.cost_usd;
  type Job = Sheet & {kind: 'c' | 'l' | 'p'; n: number; prompt: string; refs: string[]; w: number; h: number};
  const all: Job[] = [
    ...story.characters.map((c, n) => Object.assign(c, {kind: 'c' as const, n, prompt: characterPrompt(c, style, n === 0 && story.photoUrls.length > 0), refs: n === 0 ? story.photoUrls : [], w: 1280, h: 720})),
    ...story.locations.map((l, n) => Object.assign(l, {kind: 'l' as const, n, prompt: locationPrompt(l, style, row.ratio), refs: [], ...{w: size(row.ratio).width, h: size(row.ratio).height}})),
    ...story.props.map((p, n) => Object.assign(p, {kind: 'p' as const, n, prompt: propPrompt(p, style), refs: [], w: 1280, h: 720})),
  ];
  for (const s of all) {
    if (s.task) {
      const r = await pollImage(env, s.task).catch(() => null);
      if (r === 'failed') {
        s.task = null;
        s.tries++;
      } else if (r) {
        s.task = null;
        s.url = r.url;
        s.rhAt = Date.now();
        s.key = `${s.kind}${s.n}`;
        cost += costOf(r.res);
        await ctx.putUrl(`mvimg/${row.id}/${s.key}`, r.url, r.mime);
      }
    }
    if (!s.task && !s.url && s.tries < MAX_TRIES) {
      try {
        s.task = await submitSeedream(key, {prompt: s.prompt, refs: s.refs, width: s.w, height: s.h});
      } catch (e) {
        rethrowBalance(e);
        s.tries++;
        if (e instanceof RhError && !e.transient) s.tries = MAX_TRIES;
      }
    }
  }
  // Bo cac truong tam truoc khi luu
  const strip = <T extends object>(x: T) => {
    const {kind, n, prompt, refs, w, h, ...rest} = x as any;
    return rest as T;
  };
  story.characters = story.characters.map(strip);
  story.locations = story.locations.map(strip);
  story.props = story.props.map(strip);
  const done = all.every(s => s.url || (!s.task && s.tries >= MAX_TRIES));
  if (done && !story.characters.some(c => c.url) && !story.photoUrls.length && !story.locations.some(l => l.url)) {
    throw new Error('Không vẽ được ảnh nhân vật và bối cảnh');
  }
  await ctx.save({story: JSON.stringify(story), cost_usd: cost, ...(done ? {stage: 'frames'} : {})});
}

// ── 4. Keyframe moi SQ ──────────────────────────────────────────────────────
type Ref = {url: string; role: string};

/** Anh master cua SQ theo thu tu CAM: nhan vat, boi canh, dao cu. */
function mastersFor(s: StoryScene, story: Story): Ref[] {
  const refs: Ref[] = [];
  for (const id of s.chr) {
    const c = story.characters.find(x => x.id === id);
    const url = c?.url ?? (id === 'chr_01' ? story.photoUrls[0] : undefined);
    if (c && url) refs.push({url, role: `@${c.id} identity and wardrobe master for ${c.name} (${c.wardrobe})`});
  }
  const loc = story.locations.find(l => l.id === s.loc);
  if (loc?.url) refs.push({url: loc.url, role: `@${loc.id} location master: layout, materials and light`});
  for (const id of s.props ?? []) {
    const p = story.props?.find(x => x.id === id);
    if (p?.url) refs.push({url: p.url, role: `@${p.id} prop master: shape and material`});
  }
  return refs;
}

const roleList = (refs: Ref[], offset = 0) => refs.map((r, i) => `image ${i + 1 + offset} is ${r.role}`).join('; ');

function keyframePrompt(s: StoryScene, story: Story, ratio: MvRatio) {
  const refs = mastersFor(s, story);
  const chars = s.chr.map(id => story.characters.find(c => c.id === id)).filter((c): c is Character => !!c);
  const looks = chars.map(c => `${c.name}: ${c.look}`).join('. ');
  return (
    `Storyboard keyframe of a music video sequence. ${refs.length ? `REFERENCE ROLES: ${roleList(refs)}. ` : ''}` +
    `${s.keyframe} ${looks ? `Characters: ${looks}. ` : ''}Camera: ${s.camera} ${story.style}. ` +
    `${frameWord(ratio)} cinematic frame. Output a single photoreal frame. No text, no watermark, no extra people.`
  );
}

async function stepFrames(env: Env, row: StoryRow, ctx: StoryCtx) {
  const story: Story = JSON.parse(row.story!);
  const scenes: StoryScene[] = JSON.parse(row.scenes);
  const key = env.RUNNINGHUB_API_KEY;
  const {width, height} = size(row.ratio);
  let cost = row.cost_usd;

  // Anh du phong khi ve hong 2 lan: location plate, roi character master
  const fallback = (s: StoryScene) => {
    const loc = story.locations.find(l => l.id === s.loc);
    if (loc?.url && loc.key) return {rh: loc.url, view: img(row.id, loc.key)};
    const c = story.characters.find(x => x.id === s.chr[0]) ?? story.characters[0];
    if (c?.url && c.key) return {rh: c.url, view: img(row.id, c.key)};
    return null;
  };

  await Promise.all(
    scenes.map(async s => {
      if (!s.imgTask) return;
      const r = await pollImage(env, s.imgTask).catch(() => null);
      if (r === 'failed') {
        s.imgTask = null;
        if (++s.tries >= MAX_TRIES) {
          const fb = fallback(s);
          if (fb) Object.assign(s, {rhImage: fb.rh, imageUrl: fb.view, rhAt: Date.now(), status: 'framed'});
          else s.status = 'failed';
        }
      } else if (r) {
        s.imgTask = null;
        cost += costOf(r.res);
        await ctx.putUrl(`mvimg/${row.id}/${s.idx}`, r.url, r.mime);
        Object.assign(s, {rhImage: r.url, rhAt: Date.now(), imageUrl: img(row.id, String(s.idx)), status: 'framed'});
      }
    }),
  );

  let inflight = scenes.filter(s => s.imgTask).length;
  for (const s of scenes) {
    if (inflight >= MAX_INFLIGHT) break;
    if (s.rhImage || s.imgTask || s.tries >= MAX_TRIES || s.status === 'failed') continue;
    try {
      s.imgTask = await submitSeedream(key, {prompt: keyframePrompt(s, story, row.ratio), refs: mastersFor(s, story).map(r => r.url), width, height});
      s.status = 'image';
      inflight++;
    } catch (e) {
      rethrowBalance(e);
      s.tries = e instanceof RhError && !e.transient ? MAX_TRIES : s.tries + 1;
      if (s.tries >= MAX_TRIES) {
        const fb = fallback(s);
        if (fb) Object.assign(s, {rhImage: fb.rh, imageUrl: fb.view, rhAt: Date.now(), status: 'framed'});
        else s.status = 'failed';
      }
    }
  }
  if (scenes.every(s => s.status === 'failed')) throw new Error('Không vẽ được keyframe nào');
  const done = scenes.every(s => s.status === 'framed' || s.status === 'failed');
  await ctx.save({scenes: JSON.stringify(scenes), cost_usd: cost, ...(done ? {stage: 'review'} : {})});
}

// ── 5. Quay SQ bang Seedance 2.5 (sau khi khach duyet) ──────────────────────
/** Prompt Seedance 2.5 dung thu tu cua CAM (prompts/SEEDANCE_2_5_SQ.txt). Anh 1 la keyframe, sau do la cac master. */
export function seedancePrompt(s: StoryScene, story: Story, ratio: MvRatio, prev?: StoryScene, next?: StoryScene) {
  const masters = mastersFor(s, story);
  const timing = (s.timing ?? []).map(b => `${b.from.toFixed(1)}-${b.to.toFixed(1)}s: ${b.action}`).join('\n');
  return [
    `CAM CREATIVE | SEEDANCE 2.5 | ${s.sqId ?? `SQ_${s.idx + 1}`} | ${s.clipSec}s | ${ratio}`,
    `REFERENCE PRIORITY:\nimage 1 is the approved storyboard keyframe of this sequence (composition, framing, light)` +
      `${masters.length ? `; ${roleList(masters, 1)}` : ''}.\n` +
      `Priority: 1. client-approved story. 2. character and location masters. 3. continuity from the previous sequence. 4. visual style.`,
    `SCENE & INTENT:\n${s.intent || s.action} ${story.style}.`,
    `SPATIAL BLOCKING / FIRST FRAME:\n${s.blocking || s.keyframe}`,
    `CAMERA:\n${s.camera} Keep ${ratio}.`,
    `ACTION TIMING:\n${timing}\nBeats do not overlap. Natural physical inertia and contact.`,
    `CONTINUITY & TRANSITION:\nSTART STATE ${s.startState || (prev?.endState ?? 'as in the keyframe')}. END STATE ${s.endState || 'a clear closing pose'}. ` +
      `Screen direction, camera axis, prop and wardrobe states locked.${next && s.transition ? ` Next link: ${s.transition}.` : ''} Do not teleport, change identities or rebuild the location differently.`,
    `AUDIO:\nThis is a music video; the song is synchronized in post. Do not synthesize vocals, lyrics, narration, dialogue or music. Silent, natural performance with relaxed mouths, no lip sync. ${SILENT}`,
    `NEGATIVE CONSTRAINTS:\nNo new characters, bystanders or reflections of people, no unapproved locations, props, vehicles, text or logos. No on-screen titles, warped hands, faces or objects, clothing drift, physics-defying motion, duplicated people or gratuitous transitions.`,
  ].join('\n\n');
}

/** Link tren RunningHub con dung duoc khong; qua 20h thi upload lai tu KV. */
async function fresh(env: Env, viewPath: string | null | undefined, rhUrl: string | null | undefined, rhAt: number | undefined, name: string) {
  if (rhUrl && rhAt && Date.now() - rhAt < RH_URL_FRESH_MS) return {url: rhUrl, at: rhAt};
  if (!viewPath) return rhUrl ? {url: rhUrl, at: rhAt ?? 0} : null;
  const kvKey = viewPath.replace('/api/media/', '');
  const {value, metadata} = await env.BLOBS.getWithMetadata<{contentType?: string}>(kvKey, 'arrayBuffer');
  if (!value) return rhUrl ? {url: rhUrl, at: rhAt ?? 0} : null;
  return {url: await uploadMedia(env.RUNNINGHUB_API_KEY, value, metadata?.contentType ?? 'image/jpeg', name), at: Date.now()};
}

/** Lam moi link keyframe va cac master da dung lau (khach co the duyet sau vai ngay). */
async function freshRefs(env: Env, row: StoryRow, s: StoryScene, story: Story) {
  const k = await fresh(env, s.imageUrl, s.rhImage, s.rhAt, `k${s.idx}.jpg`);
  if (k) Object.assign(s, {rhImage: k.url, rhAt: k.at});
  for (const m of [...story.characters, ...story.locations, ...(story.props ?? [])]) {
    if (!m.key) continue;
    const r = await fresh(env, img(row.id, m.key), m.url, m.rhAt, `${m.key}.jpg`);
    if (r) Object.assign(m, {url: r.url, rhAt: r.at});
  }
}

async function stepClips(env: Env, row: StoryRow, ctx: StoryCtx) {
  const scenes: StoryScene[] = JSON.parse(row.scenes);
  const story: Story = JSON.parse(row.story!);
  const tier = tierOf(story);
  const key = env.RUNNINGHUB_API_KEY;
  let cost = row.cost_usd;
  const giveUp = (s: StoryScene, why?: string) =>
    Object.assign(s, {kind: 'still', clipSec: 0, status: 'done', clipTask: null, ...(why ? {clipError: why.slice(0, 300)} : {})});

  await Promise.all(
    scenes.map(async s => {
      if (s.status !== 'clip' || !s.clipTask) return;
      const res = await queryTask(key, s.clipTask).catch(() => null);
      if (!res) return;
      await keepRaw(env.BLOBS, res);
      if (isFailure(res.status)) {
        s.clipTask = null;
        if (++s.clipTries >= MAX_TRIES) giveUp(s, res.errorMessage || res.errorCode || res.status);
        else s.status = 'framed';
        return;
      }
      if (!isSuccess(res.status)) return;
      const [v] = outputsOf(res, 'video');
      s.clipTask = null;
      if (!v) {
        if (++s.clipTries >= MAX_TRIES) giveUp(s);
        else s.status = 'framed';
        return;
      }
      cost += costOf(res);
      await ctx.putUrl(`mvclip/${row.id}/${s.idx}`, v.url, v.mime);
      Object.assign(s, {clipUrl: `/api/media/mvclip/${row.id}/${s.idx}`, status: 'done'});
    }),
  );

  let inflight = scenes.filter(s => s.clipTask).length;
  let refreshed = false;
  for (const [i, s] of scenes.entries()) {
    if (inflight >= MAX_INFLIGHT) break;
    if (s.status !== 'framed' || s.clipTask) continue;
    try {
      if (!refreshed) {
        for (const x of scenes) if (x.status === 'framed') await freshRefs(env, row, x, story);
        refreshed = true;
      }
      const refs = [s.rhImage!, ...mastersFor(s, story).map(r => r.url)];
      s.clipTask = await submitSeedance25(key, {
        prompt: seedancePrompt(s, story, row.ratio, scenes[i - 1], scenes[i + 1]),
        images: refs,
        seconds: s.clipSec,
        ratio: row.ratio,
        resolution: tier.resolution,
      });
      s.status = 'clip';
      inflight++;
    } catch (e) {
      rethrowBalance(e);
      if ((e instanceof RhError && !e.transient) || ++s.clipTries >= MAX_TRIES) giveUp(s, e instanceof Error ? e.message : String(e));
    }
  }
  // SQ ve hong ca keyframe: bo qua (ghep video se de man den ngan) -> danh dau xong
  for (const s of scenes) if (s.status === 'failed') giveUp(s);
  const done = scenes.every(s => s.status === 'done');
  await ctx.save({scenes: JSON.stringify(scenes), story: JSON.stringify(story), cost_usd: cost, ...(done ? {stage: 'ready'} : {})});
}

// ── timeline.json theo schema CAM (templates/timeline): de sau nay ghep server bang Creatomate/FFmpeg ──
export function storyTimeline(row: StoryRow, origin: string) {
  const scenes: StoryScene[] = JSON.parse(row.scenes);
  const {width, height} = size(row.ratio);
  const shots = scenes.map(s => ({
    sq_id: s.sqId ?? `SQ_${String(s.idx + 1).padStart(3, '0')}`,
    source: s.clipUrl ? `${origin}${s.clipUrl}` : s.imageUrl ? `${origin}${s.imageUrl}` : '',
    kind: s.clipUrl ? 'video' : 'image',
    song_in: Math.round(s.start * 1000) / 1000,
    in: 0,
    duration: Math.round((s.end - s.start) * 1000) / 1000,
    render_duration: s.clipSec,
    approved: row.stage === 'ready' || row.stage === 'clips',
    transition_in: 'cut',
  }));
  const total = Math.round(shots.reduce((a, s) => a + s.duration, 0) * 1000) / 1000;
  return {
    width, height, fps: 24,
    music: {source_url: `${origin}/api/media/audio/${row.order_id}/${row.take}`, duration: row.duration},
    shots,
    total_video_duration: total,
    picture_lock: false,
    notes: Math.abs(total - row.duration) > 1 / 24 ? [`Tổng SQ ${total}s lệch độ dài nhạc ${row.duration}s`] : [],
  };
}

// ── View ────────────────────────────────────────────────────────────────────
export function storyView(row: StoryRow): Pick<MvView, 'sheets' | 'logline' | 'timing' | 'clipCostUsd' | 'tier' | 'spine'> & {scenes: MvScene[]} {
  const story: Story | null = row.story ? JSON.parse(row.story) : null;
  const scenes: StoryScene[] = JSON.parse(row.scenes);
  const sheets = story
    ? [
        ...story.characters.filter(c => c.key).map(c => ({label: `Nhân vật · ${c.name}`, url: img(row.id, c.key!)})),
        ...story.locations.filter(l => l.key).map((l, i) => ({label: `Bối cảnh ${i + 1}`, url: img(row.id, l.key!)})),
        ...(story.props ?? []).filter(p => p.key).map((p, i) => ({label: `Đạo cụ ${i + 1}`, url: img(row.id, p.key!)})),
      ]
    : [];
  const sqReady = row.stage !== 'timing' && row.stage !== 'script';
  return {
    sheets,
    logline: story?.logline ?? null,
    spine: story?.spine ?? null,
    timing: story ? story.timing : null,
    tier: story?.tier ?? null,
    clipCostUsd: sqReady ? clipCostUsd(tierOf(story).resolution, scenes) : 0,
    scenes: scenes.map(s => ({
      idx: s.idx, start: s.start, end: s.end, section: s.section, lines: s.lines, kind: s.kind, clipSec: s.clipSec,
      imageUrl: s.imageUrl, clipUrl: s.clipUrl, status: s.status, action: s.action, lineTimes: s.lineTimes,
      sqId: s.sqId, function: s.function, camera: s.camera,
    })),
  };
}
