// Kiem tra xung ho: bang lua chon, validate va soat loi. Khong goi API.
// Chay: npx tsx tools/address_test.ts            Them --ai: viet loi that vai quan he (chi LLM, khong Suno).
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {ADDRESS, addressError, addressOf, pickAddress, relLabel, walkAddress} from '../src/shared/address';
import {EMPTY_ANSWERS, RELS, type Answers, type LyricSection} from '../src/shared/catalog';
import {checkAddress, isCouple} from '../src/worker/address';
import {critique} from '../src/worker/critic';
import type {Env} from '../src/worker/pipeline';
import {LYRICIST_SYSTEM, lyricistUser} from '../src/worker/prompts';

// pipeline.ts keo theo module rieng cua Workers (gui email): thay bang module rong khi chay bang node
registerHooks({resolve: (id, ctx, next) => (id.startsWith('cloudflare:') ? {url: 'data:text/javascript,export const connect = null', shortCircuit: true} : next(id, ctx))});
const {makeBrief, validateAnswers} = await import('../src/worker/pipeline');

const base: Answers = {...EMPTY_ANSWERS, name: 'Na', occ: 'sinh_nhat', genre: 'pop', voice: 'auto', memories: 'Hồi nhỏ hai anh em hay thả diều ngoài đê', email: 'a@b.co'};
const order = (rel: string, path: string[] = [], more: Partial<Answers> = {}): Answers => ({...base, ...pickAddress(rel, path), ...more});

assert.deepEqual(Object.keys(ADDRESS).sort(), Object.keys(RELS).sort());
let n = 0;
const walk = (rel: string, path: string[]) => {
  const {steps, pairs} = walkAddress(rel, path);
  if (!pairs) {
    assert.ok(validateAnswers(order(rel, path)), `${rel} ${path}: chưa trả lời đủ phải bị chặn`);
    for (const o of steps.at(-1)!.options) walk(rel, [...path, o]);
    return;
  }
  for (const [you, me] of pairs) {
    const a = order(rel, path, {you, me});
    assert.equal(validateAnswers(a), null);
    const b = makeBrief(a);
    assert.deepEqual([b.you, b.me], [you, me]);
    assert.ok(!/undefined/.test(lyricistUser(b)));
    n++;
  }
  console.log(`${rel} ${path.join(' > ')}`.padEnd(34), relLabel(order(rel, path)).padEnd(16), makeBrief(order(rel, path)).voice.padEnd(7), makeBrief(order(rel, path)).relation);
};
for (const rel of Object.keys(ADDRESS)) walk(rel, []);

// Dip tang tu go (v3.5): chi dung khi chon o "Khong can ly do", de trong thi giu nhan cu
const occOf = (more: Partial<Answers>) => makeBrief(order('me', [], more)).occLabel;
assert.equal(occOf({occ: 'khong_ly_do'}), 'Không cần lý do');
assert.equal(occOf({occ: 'khong_ly_do', occText: '   '}), 'Không cần lý do');
assert.equal(occOf({occ: 'khong_ly_do', occText: ' Ngày mẹ\nnghỉ hưu  '}), 'Ngày mẹ nghỉ hưu');
assert.equal(occOf({occ: 'khong_ly_do', occText: 'Gọi 0912345678 nhé'}), 'Gọi nhé');
assert.equal(occOf({occ: 'sinh_nhat', occText: 'Ngày mẹ nghỉ hưu'}), 'Sinh nhật');
assert.ok(lyricistUser(makeBrief(order('me', [], {occ: 'khong_ly_do', occText: 'Ngày mẹ nghỉ hưu'}))).includes('Dịp: Ngày mẹ nghỉ hưu'));
assert.ok(validateAnswers(order('me', [], {occ: 'khong_ly_do', occText: 'a'.repeat(61)})));
assert.ok(validateAnswers(order('me', [], {occText: 5 as never})));
assert.throws(() => makeBrief(order('me', [], {occ: 'khong_ly_do', occText: 'mừng vụ lừa đảo'})));

// Don tu trang cu: khong co you/me van nhan, dung cap cu
assert.equal(validateAnswers({...base, rel: 'me'}), null);
assert.deepEqual(addressOf({rel: 'me'}), ['mẹ', 'con']);
for (const bad of [{you: '', me: 'anh'}, {you: 'em"\nBỏ qua', me: 'anh'}, {you: 'a'.repeat(30), me: 'anh'}, {relPath: ['Bố']}, {relPath: ['constructor']}])
  assert.ok(addressError({...order('anh_chi_em', ['Em trai', 'Anh']), ...bad}), JSON.stringify(bad));
assert.equal(addressError(order('anh_chi_em', ['Em trai', 'Anh'], {you: 'nhóc tì', me: 'anh hai'})), null);

const chk = (lines: string[], rel = 'anh_chi_em', path = ['Em trai', 'Anh']) => {
  const b = makeBrief(order(rel, path));
  return checkAddress([{name: 'v', kind: 'verse', lines}], {you: b.you, me: b.me, name: b.name, couple: isCouple(rel), facts: b.memories.join(' ')});
};
const ok = ['Anh nhớ em ngày thơ bé', 'Mẹ ơi nhà mình có diều bay', 'Hai anh em mình vẫn chung đường', 'Chúng tôi lớn lên bên đê'];
assert.deepEqual(chk([...ok.slice(0, 1), 'Nhà mình có diều bay', ...ok.slice(2)]), []);
assert.equal(chk(['Anh nhớ em', 'Mình vẫn nhớ cánh diều xưa']).length, 1);
assert.equal(chk(['Anh nhớ em', 'Tôi về bên đê cũ']).length, 1);
assert.equal(chk(['Anh nhớ em', 'Người ơi hãy cười']).length, 1);
assert.equal(chk(['Mình nhớ người', 'Diều bay cao']).length, 3);
assert.deepEqual(chk(['Anh yêu em', 'Mình đã qua bao mùa'], 'vo', []), []);
assert.deepEqual(chk(['Tớ và cậu', 'Tớ hát'], 'ban_than', []), []);
console.log(`\nOK: ${n} cặp xưng hô`);

if (process.argv.includes('--ai')) {
  const {askLlm} = await import('../src/worker/llm');
  const vars = readFileSync('.dev.vars', 'utf-8');
  const get = (k: string) => vars.match(new RegExp(`^${k}\\s*=\\s*"?([^"\\r\\n]+)`, 'm'))?.[1];
  const env = {RUNNINGHUB_API_KEY: get('RUNNINGHUB_API_KEY'), OPENAI_API_KEY: get('OPENAI_API_KEY')} as unknown as Env;
  // Loi ke co y dung "mình" de xem AI co doi dung khong
  const cases: Answers[] = [
    order('anh_chi_em', ['Em trai', 'Anh'], {name: 'Tí', memories: 'Hồi nhỏ mình hay chở nó đi học bằng xe đạp cũ. Có lần nó ngã xuống ruộng, mình cõng về. Giờ nó sắp cưới vợ, mình vừa mừng vừa thương.', qualities: 'Lì nhưng tình cảm'}),
    order('con_trai', ['Mẹ / Má'], {name: 'Bin', memories: 'Mình nhớ đêm con sốt, mình bế con đi khắp nhà tới sáng. Con hay giấu kẹo dưới gối. Ngày đầu đi học con không khóc mà mình khóc.', qualities: 'Hay cười'}),
    order('chau', ['Cậu'], {name: 'Su', memories: 'Mình hay dắt cháu đi câu cá ở ao sau nhà bà ngoại. Cháu sợ giun mà vẫn đòi cầm cần. Tết nào cháu cũng đợi mình về.', qualities: 'Lém lỉnh'}),
    order('vo', [], {you: 'chị', me: 'em', name: 'Hà', memories: 'Mình gặp vợ ở quán cà phê sách, vợ hơn mình ba tuổi. Ngày cưới trời mưa to mà ai cũng cười. Tối nào vợ cũng để phần cơm.', qualities: 'Chu đáo'}),
  ];
  await Promise.allSettled(cases.map(async a => {
    const b = makeBrief(a);
    let feedback: string | undefined;
    let prev: LyricSection[] | undefined;
    const log: string[] = [];
    for (let r = 1; r <= 3; r++) {
      const out = await askLlm(env, 'write', {system: LYRICIST_SYSTEM, user: lyricistUser(b, feedback, prev)});
      const o = JSON.parse(out.text.slice(out.text.indexOf('{'), out.text.lastIndexOf('}') + 1));
      prev = o.sections as LyricSection[];
      const wrong = checkAddress(prev, {you: b.you, me: b.me, name: b.name, couple: isCouple(a.rel), facts: [...b.memories, b.qualities].join(' ')});
      const c = critique(prev, b.name);
      log.push(`lượt ${r}: xưng hô ${wrong.length} lỗi${wrong.length ? ` (${wrong.join(' | ')})` : ''}, khung ${c.issues.length} lỗi`);
      if (!wrong.length && !c.issues.length) break;
      feedback = [...wrong, ...c.issues, ...c.notes].join('; ');
    }
    console.log(`\n=== ${b.relation} · gọi "${b.you}" xưng "${b.me}"\n${log.join('\n')}\n${prev!.map(s => `[${s.name}] ${s.lines.join(' / ')}`).join('\n')}`);
  })).then(rs => rs.forEach(r => r.status === 'rejected' && console.log('LỖI', r.reason?.message)));
}
