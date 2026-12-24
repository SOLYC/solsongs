// Bench viet loi theo skill sol-songwriting: dung dung prompt (src/worker/prompts.ts) va critic (src/worker/critic.ts),
// vong sua giong stepLyrics (1 lan viet + toi da 2 lan sua). Chi goi LLM, khong goi Suno.
// Chay: npx tsx tools/bench_skill.ts [model ...]   Ket qua: out/bench/skill-<stamp>.json
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import type {LyricSection} from '../src/shared/catalog';
import {critique} from '../src/worker/critic';
import type {Brief} from '../src/worker/pipeline';
import {LYRICIST_SYSTEM, lyricistUser} from '../src/worker/prompts';
import {chatText} from '../src/worker/runninghub';

const KEY = readFileSync('.dev.vars', 'utf-8').match(/^RUNNINGHUB_API_KEY\s*=\s*"?([^"\r\n]+)/m)![1];
const MODELS = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['openai/gpt-6.1-sol', 'openai/gpt-6.2-sol', 'google/gemini-4-neon', 'anthropic/claude-opus-5.5', 'anthropic/claude-fable-5.2'];
const MAX_ROUNDS = 3;

const CASES: Brief[] = [
  {
    name: 'Mẹ Thu', you: 'mẹ', me: 'con', occLabel: 'Sinh nhật', genreLabel: 'Ballad Việt', sender: 'Con gái Minh Anh',
    dedication: 'Chúc mẹ luôn khoẻ và cười thật nhiều', voice: 'female',
    qualities: 'Hiền, hay cười, tối nào cũng gọi điện hỏi con ăn cơm chưa',
    memories: ['Hồi nhỏ ngày mưa nào mẹ cũng đạp xe chở mình đi học, áo mưa trùm kín hai mẹ con', 'Mẹ hay nấu canh chua cá lóc mỗi chủ nhật', 'Giờ con đi làm xa ở Sài Gòn, mỗi lần về mẹ đứng đợi ở đầu ngõ'],
  },
  {
    name: 'Hà', you: 'em', me: 'anh', occLabel: 'Kỷ niệm ngày cưới', genreLabel: 'Pop Việt', sender: 'Chồng Tuấn',
    dedication: 'Mười năm rồi, anh vẫn chọn em', voice: 'male',
    qualities: 'Hay càm ràm nhưng chu đáo, thích hoa cúc hoạ mi',
    memories: ['Gặp nhau ở quán cà phê sách trên phố Hàng Bông, em làm đổ ly trà đá vào áo anh', 'Đám cưới trời mưa to, khách ướt hết mà ai cũng cười', 'Hai đứa nhỏ hay chen giữa bố mẹ mỗi tối xem phim'],
  },
];

function parse(text: string): {title: string; sections: LyricSection[]} {
  const s = text.indexOf('{');
  const e = text.lastIndexOf('}');
  const o = JSON.parse(text.slice(s, e + 1));
  return {
    title: String(o.title ?? ''),
    sections: (o.sections ?? []).map((x: any) => ({name: String(x.name ?? ''), kind: x.kind, lines: (x.lines ?? []).map(String).filter(Boolean)})),
  };
}

async function run(model: string, b: Brief) {
  const rounds: {sec: number; issues: string[]; notes: string[]; score: number; tokens: number; error?: string}[] = [];
  let feedback: string | undefined;
  let prev: LyricSection[] | undefined;
  let last: {title: string; sections: LyricSection[]} | null = null;
  for (let r = 1; r <= MAX_ROUNDS; r++) {
    const t0 = Date.now();
    try {
      const out = await chatText(KEY, {model, effort: 'none', maxTokens: 6000, system: LYRICIST_SYSTEM, user: lyricistUser(b, feedback, feedback ? prev : undefined)});
      last = parse(out.text);
      const c = critique(last.sections, b.name);
      rounds.push({sec: (Date.now() - t0) / 1000, issues: c.issues, notes: c.notes, score: c.score, tokens: out.usage.input + out.usage.output});
      if (!c.issues.length) break;
      feedback = [...c.issues, ...c.notes].join('; ');
      prev = last.sections;
    } catch (e) {
      rounds.push({sec: (Date.now() - t0) / 1000, issues: [], notes: [], score: 0, tokens: 0, error: String(e)});
      feedback = String(e);
    }
  }
  const ok = rounds.length > 0 && !rounds[rounds.length - 1].error && !rounds[rounds.length - 1].issues.length;
  const total = rounds.reduce((s, x) => s + x.sec, 0);
  console.log(`${model.padEnd(28)} ${b.name.padEnd(7)} ${ok ? 'PASS' : 'FAIL'} rounds=${rounds.length} total=${total.toFixed(0)}s per=${rounds.map(x => x.sec.toFixed(0)).join('/')} issues=${rounds.map(x => x.error ? 'ERR' : x.issues.length).join('/')}`);
  return {model, case: b.name, ok, total, rounds, lyrics: last};
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const results = await Promise.all(MODELS.flatMap(m => CASES.map(c => run(m, c))));
mkdirSync('out/bench', {recursive: true});
writeFileSync(`out/bench/skill-${stamp}.json`, JSON.stringify(results, null, 1));
console.log(`out/bench/skill-${stamp}.json`);
