// Tao bai trong khung chat: doc cau khach go, hoi them ve ky niem, goi y huong bai. Khong luu gi: ban nhap (ca cau chuyen)
// nam o trinh duyet cua khach cho toi khi khach bam tao bai (POST /api/orders nhu bang hoi). Prompt: composePrompts.ts.
import {type AngleIdea, cleanAngle, cleanFields, COMPOSE_TEXT_MAX, type ComposeStep, type Draft, MAX_ASK, MEMORY_MAX, MEMORY_MIN, type ReadResult, type StoryResult} from '../shared/compose';
import {relationText} from './address';
import {parseRead, parseStory, READ_SYSTEM, readUser, STORY_SYSTEM, storyUser} from './composePrompts';
import {askLlm} from './llm';
import {type Env, isBlocked} from './pipeline';
import {mask, SupportError, takeTurn, type Who} from './supportChat';

/** Luot goi AI moi ngay khi tao bai, tinh rieng voi cau hoi ho tro. Mot bai thuong het 3-6 luot. */
export const COMPOSE_DAILY = {user: 60, guest: 25, ip: 150};
const LIMIT = 'Hôm nay bạn đã dùng hết lượt gợi ý. Bạn điền tiếp bằng mẫu nhé, những gì đã kể vẫn còn.';
const STEPS: ComposeStep[] = ['who', 'occ', 'path', 'adr', 'name', 'mem', 'angle', 'genre', 'voice', 'sum'];

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const list = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.slice(0, n).map(x => text(x, max)).filter(Boolean) : []);

/** Ban nhap tu trinh duyet gui len: chi giu gia tri hop le. */
function draftOf(v: unknown): Draft {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {...cleanFields(o), memories: mask(text(o.memories, MEMORY_MAX)), asked: list(o.asked, MAX_ASK, 300)};
}
const ideasOf = (v: unknown): AngleIdea[] => (Array.isArray(v) ? v.slice(0, 3) : []).flatMap(x => {
  const a = cleanAngle(x);
  return a ? [{...a, genre: '', mood: ''}] : [];
});

export async function compose(env: Env, w: Who, raw: unknown): Promise<ReadResult | StoryResult> {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = draftOf(b.draft);
  const said = mask(text(b.text, COMPOSE_TEXT_MAX));
  const isRead = b.do === 'read';
  if (isRead ? !said || !STEPS.includes(b.step as ComposeStep) : b.do !== 'story' || !d.rel || !d.occ || !d.you || !d.me || !d.name || d.memories.length < MEMORY_MIN) {
    throw new SupportError('Dữ liệu không hợp lệ.', 400);
  }
  if (isBlocked(`${said} ${d.memories}`)) return {lead: 'Nội dung này mình chưa làm thành bài hát được. Bạn kể cho mình một chuyện khác nhé.', question: '', ideas: [], refused: true};
  const giveBack = await takeTurn(env, w, 'tao:', COMPOSE_DAILY, LIMIT).then(t => t.giveBack);
  try {
    let out: ReadResult | StoryResult | null;
    if (isRead) {
      out = parseRead((await askLlm(env, 'read', {system: READ_SYSTEM, user: readUser(d, b.step as ComposeStep, said, ideasOf(b.ideas))})).text, d);
    } else {
      const wish = mask(text(b.wish, 200));
      const seen = list(b.seen, 9, 60);
      const now = b.now === true || !!wish || seen.length > 0 || d.asked.length >= MAX_ASK;
      out = parseStory((await askLlm(env, 'story', {system: STORY_SYSTEM, user: storyUser(d, relationText({rel: d.rel!, relPath: d.relPath}), {now, seen, wish})})).text, now);
    }
    if (!out) throw new Error('AI trả sai khuôn');
    return out;
  } catch (e) {
    await giveBack();
    console.warn('compose_failed', e instanceof Error ? e.message : String(e));
    throw new SupportError('Mình chưa trả lời được lúc này.', 502);
  }
}
