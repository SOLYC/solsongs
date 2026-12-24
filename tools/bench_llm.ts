// Bench ca chuoi LLM cua mot bai (phan tich -> viet loi -> phoi nhac) bang dung code cua worker, khong goi Suno.
// Chay: npx tsx tools/bench_llm.ts [cau hinh ...]     Ket qua: out/bench/llm-<stamp>.json
//   low | medium | high   GPT-6.2 Sol goi thang OpenAI, muc suy nghi tuong ung
//   fast | medfast        nhu low | medium, them service_tier=priority (gia gap doi)
//   rh                    nhu ban dang chay: RunningHub (Sonnet phan tich va phoi nhac, Sol viet loi), khong cho nhay sang OpenAI
// Ton tien that: khoang $0.03 moi bai (fast gap doi).
import {AsyncLocalStorage} from 'node:async_hooks';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {pickAddress} from '../src/shared/address';
import {EMPTY_ANSWERS, WRITERS, type Answers, type LyricSection} from '../src/shared/catalog';
import type {Env} from '../src/worker/pipeline';
import {LYRICIST_SYSTEM, lyricistUser} from '../src/worker/prompts';

registerHooks({resolve: (id, ctx, next) => (id.startsWith('cloudflare:') ? {url: 'data:text/javascript,export const connect = null', shortCircuit: true} : next(id, ctx))});
const {directorInput, makeBrief, parseLyricsJson, review, validateAnswers} = await import('../src/worker/pipeline');
const {analyzeStory, directMusic} = await import('../src/worker/director');
const {lyricsText} = await import('../src/worker/llm');

const vars = readFileSync('.dev.vars', 'utf-8');
const get = (k: string) => vars.match(new RegExp(`^${k}\\s*=\\s*"?([^"\\r\\n]+)`, 'm'))?.[1];
const env = {RUNNINGHUB_API_KEY: get('RUNNINGHUB_API_KEY'), OPENAI_API_KEY: get('OPENAI_API_KEY')} as unknown as Env;

const ARMS: Record<string, {effort?: string; tier?: string}> = {low: {effort: 'low'}, medium: {effort: 'medium'}, high: {effort: 'high'}, fast: {effort: 'low', tier: 'priority'}, medfast: {effort: 'medium', tier: 'priority'}, rh: {}};
/** USD moi 1 trieu token, gia OpenAI 2026-12-24 (developers.openai.com/api/docs/pricing). */
const PRICE = {in: 2, cached: 0.1, write: 2.5, out: 10};

type Call = {step: string; sec: number; status: number; in: number; cached: number; write: number; out: number; think: number; usd: number; tier?: string};
const ctx = new AsyncLocalStorage<{arm: string; step: string; calls: Call[]}>();
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: any, init: any) => {
  const s = ctx.getStore();
  if (!s) return realFetch(url, init);
  const viaRh = !String(url).includes('api.openai.com');
  // Chan duong con lai de moi cau hinh chi do dung mot duong
  if (viaRh !== (s.arm === 'rh')) return new Response('{"error":{"message":"bench: chan"}}', {status: viaRh ? 502 : 400});
  const t0 = Date.now();
  if (viaRh) {
    const r = await realFetch(url, init);
    const text = await r.text();
    s.calls.push({step: s.step, sec: (Date.now() - t0) / 1000, status: r.status, in: 0, cached: 0, write: 0, out: 0, think: 0, usd: 0});
    return new Response(text, {status: r.status});
  }
  const arm = ARMS[s.arm];
  const body = {...JSON.parse(init.body), reasoning_effort: arm.effort, ...(arm.tier && {service_tier: arm.tier})};
  const r = await realFetch(url, {...init, body: JSON.stringify(body)});
  const j: any = await r.json();
  const u = j.usage ?? {};
  const cached = u.prompt_tokens_details?.cached_tokens ?? 0;
  const write = u.prompt_tokens_details?.cache_write_tokens ?? 0;
  const inp = u.prompt_tokens ?? 0;
  const out = u.completion_tokens ?? 0;
  const usd = (((inp - cached - write) * PRICE.in + cached * PRICE.cached + write * PRICE.write + out * PRICE.out) / 1e6) * (arm.tier ? 2 : 1);
  s.calls.push({step: s.step, sec: (Date.now() - t0) / 1000, status: r.status, in: inp, cached, write, out, think: u.completion_tokens_details?.reasoning_tokens ?? 0, usd, tier: j.service_tier});
  return Response.json(j, {status: r.status});
}) as typeof fetch;
console.warn = () => {};

const order = (rel: string, path: string[], more: Partial<Answers>): Answers =>
  ({...EMPTY_ANSWERS, voice: 'auto', email: 'a@b.co', ...pickAddress(rel, path), ...more}) as Answers;
// Cau chuyen hu cau, du do dai va muc kho (ke rat ngan, ke lan "minh", hai huoc, tuong nho)
const CASES: Record<string, Answers> = {
  me: order('me', [], {name: 'Thu', occ: 'sinh_nhat', genre: 'ballad', sender: 'Minh Anh', dedication: 'Chúc mẹ luôn khoẻ và cười thật nhiều', qualities: 'Hiền, hay cười, tối nào cũng gọi điện hỏi con ăn cơm chưa', memories: 'Hồi nhỏ ngày mưa nào mẹ cũng đạp xe chở mình đi học, áo mưa trùm kín hai mẹ con. Mẹ hay nấu canh chua cá lóc mỗi chủ nhật. Giờ con đi làm xa ở Sài Gòn, mỗi lần về mẹ đứng đợi ở đầu ngõ.'}),
  vo: order('vo', [], {name: 'Hà', occ: 'ky_niem', genre: 'pop', sender: 'Tuấn', dedication: 'Mười năm rồi, anh vẫn chọn em', qualities: 'Hay càm ràm nhưng chu đáo, thích hoa cúc hoạ mi', memories: 'Gặp nhau ở quán cà phê sách, em làm đổ ly trà đá vào áo anh. Đám cưới trời mưa to, khách ướt hết mà ai cũng cười. Hai đứa nhỏ hay chen giữa bố mẹ mỗi tối xem phim.'}),
  em: order('anh_chi_em', ['Em trai', 'Anh'], {name: 'Tí', occ: 'dam_cuoi', genre: 'acoustic', sender: 'Anh Hai', qualities: 'Lì nhưng tình cảm', memories: 'Hồi nhỏ mình hay chở nó đi học bằng xe đạp cũ. Có lần nó ngã xuống ruộng, mình cõng về. Giờ nó sắp cưới vợ, mình vừa mừng vừa thương.'}),
  ngan: order('con_gai', ['Bố / Ba'], {name: 'Cam', occ: 'khong_ly_do', genre: 'rnb', memories: 'Ngày nào cũng đòi bố bế'}),
  ban: order('ban_than', [], {name: 'Long', occ: 'sinh_nhat', genre: 'indie', sender: 'Khoa', qualities: 'Hay trễ hẹn, lúc nào cũng cười trước rồi mới xin lỗi', memories: 'Hồi đại học hai đứa ở trọ chung, cuối tháng chia nhau gói mì. Có lần xe hết xăng giữa đêm, dắt bộ năm cây số vẫn hát ầm lên.'}),
  ba: order('ong_ba', ['Bà'], {name: 'Sáu', occ: 'tuong_nho', genre: 'dan_ca', sender: 'Cháu Lan', dedication: 'Cháu vẫn nhớ bà mỗi mùa cau trổ', qualities: 'Tóc bạc, hay nhai trầu, kể chuyện rất hay', memories: 'Mùa hè nào cháu cũng về quê ngủ với bà, bà quạt nan cho tới khi cháu ngủ. Bà hay giấu phần bánh đa cho cháu. Bà mất hai năm rồi, giàn trầu vẫn xanh.'}),
  thay: order('thay_co', ['Cô'], {name: 'Hương', occ: 'cam_on', genre: 'ballad', sender: 'Lớp 12A3', qualities: 'Nghiêm mà thương học trò', memories: 'Cô ở lại chiều muộn giảng lại bài cho mấy đứa học yếu. Ngày bế giảng cô phát cho mỗi đứa một lá thư viết tay.'}),
  nguoiyeu: order('nguoi_yeu_nam', [], {name: 'Đăng', occ: 'yeu_xa', genre: 'lofi', dedication: 'Đợi em về nhé', qualities: 'Ít nói, hay lo', memories: 'Anh ở Đà Nẵng, em ở Hà Nội, tối nào cũng để máy gọi tới khi ngủ quên. Lần gần nhất gặp nhau hai đứa đi ăn bánh tráng ngoài biển rồi gặp mưa.'}),
};
for (const [k, a] of Object.entries(CASES)) if (validateAnswers(a)) throw new Error(`${k}: ${validateAnswers(a)}`);

async function song(arm: string, name: string) {
  const a = CASES[name];
  const b = makeBrief(a);
  const s = {arm, step: 'analyze', calls: [] as Call[]};
  return ctx.run(s, async () => {
    const t0 = Date.now();
    const an = await analyzeStory(env, b);
    if (an) b.analysis = an.analysis;
    s.step = 'write';
    const rounds: string[][] = [];
    let feedback: string | undefined;
    let last: {title: string; sections: LyricSection[]} | undefined;
    let score = 0;
    for (let r = 1; r <= 3; r++) {
      try {
        const out = await lyricsText(env, {model: WRITERS.sol.model, system: LYRICIST_SYSTEM, user: lyricistUser(b, feedback, feedback ? last?.sections : undefined)});
        last = parseLyricsJson(out.text);
        const c = review(a, b, last.sections);
        rounds.push(c.issues);
        score = c.score;
        if (!c.issues.length) break;
        feedback = [...c.issues, ...c.notes].join('; ');
      } catch (e) {
        feedback = e instanceof Error ? e.message : String(e);
        rounds.push([`LỖI: ${feedback}`]);
      }
    }
    s.step = 'direct';
    const dir = last ? await directMusic(env, directorInput(a, b, last.sections)) : null;
    const sec = (Date.now() - t0) / 1000;
    const ok = !rounds.at(-1)!.length;
    console.log(`${arm.padEnd(7)} ${name.padEnd(9)} ${ok ? 'đạt' : 'KHÔNG'} ${rounds.length} lượt  phân tích ${an ? 'ok' : 'HỎNG'}  phối ${dir ? 'ok' : 'HỎNG'}  ${sec.toFixed(1)}s  $${s.calls.reduce((x, c) => x + c.usd, 0).toFixed(4)}`);
    return {arm, case: name, ok, rounds, score, sec, analysis: an?.analysis ?? null, lyrics: last ?? null, direction: dir?.direction ?? null, calls: s.calls};
  });
}

const arms = process.argv.slice(2).length ? process.argv.slice(2) : ['low', 'medium', 'fast'];
if (arms.some(x => !ARMS[x])) throw new Error(`Cấu hình: ${Object.keys(ARMS).join(', ')}`);
const results = await Promise.all(arms.flatMap(arm => Object.keys(CASES).map(c => song(arm, c))));

const med = (v: number[]) => [...v].sort((x, y) => x - y)[Math.floor((v.length - 1) / 2)] ?? 0;
console.log('\ncấu hình  bước      gọi  giây(giữa)  giây(max)  vào  ra  nghĩ  $/lần');
for (const arm of arms) {
  const rs = results.filter(r => r.arm === arm);
  for (const step of ['analyze', 'write', 'direct']) {
    const cs = rs.flatMap(r => r.calls).filter(c => c.step === step);
    const avg = (f: (c: Call) => number) => cs.reduce((x, c) => x + f(c), 0) / (cs.length || 1);
    console.log(arm.padEnd(9), step.padEnd(9), String(cs.length).padEnd(4), med(cs.map(c => c.sec)).toFixed(1).padStart(6), Math.max(...cs.map(c => c.sec)).toFixed(1).padStart(10), avg(c => c.in).toFixed(0).padStart(8), avg(c => c.out).toFixed(0).padStart(5), avg(c => c.think).toFixed(0).padStart(5), avg(c => c.usd).toFixed(4).padStart(8));
  }
  console.log(arm.padEnd(9), `CẢ BÀI: giữa ${med(rs.map(r => r.sec)).toFixed(1)}s, max ${Math.max(...rs.map(r => r.sec)).toFixed(1)}s, $${(rs.flatMap(r => r.calls).reduce((x, c) => x + c.usd, 0) / rs.length).toFixed(4)}/bài, đạt ${rs.filter(r => r.ok).length}/${rs.length}, đạt ngay lượt đầu ${rs.filter(r => r.ok && r.rounds.length === 1).length}/${rs.length}`);
}
console.log(`Tổng $${results.flatMap(r => r.calls).reduce((x, c) => x + c.usd, 0).toFixed(3)}`);
mkdirSync('out/bench', {recursive: true});
const file = `out/bench/llm-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`;
writeFileSync(file, JSON.stringify(results, null, 1));
console.log(file);
