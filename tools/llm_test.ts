// Kiem tra duong goi LLM (src/worker/llm.ts): dung tham so, nhay du phong, het gio, loi tam thoi. fetch gia, khong ton tien.
//   npx tsx tools/llm_test.ts
import assert from 'node:assert/strict';
import {askLlm, isTransientLlm, type LlmTask} from '../src/worker/llm';
import type {Env} from '../src/worker/pipeline';

type Mode = number | 'mang' | 'treo' | 'dut' | 'rong';
let oa: Mode = 200;
let rh: Mode = 200;
let calls: {to: 'oa' | 'rh'; body: any}[] = [];
console.warn = () => {};
globalThis.fetch = (async (url: string, init: RequestInit) => {
  const to = url.startsWith('https://api.openai.com/') ? 'oa' : url.startsWith('https://www.runninghub.ai/llm/v1/') ? 'rh' : assert.fail(url);
  calls.push({to, body: JSON.parse(init.body as string)});
  const m = to === 'oa' ? oa : rh;
  if (m === 'mang') throw new TypeError('fetch failed');
  if (m === 'treo') return new Promise((_, no) => init.signal!.addEventListener('abort', () => no(init.signal!.reason)));
  if (m === 'dut') return new Response(to === 'oa' ? '{"choices":[{"mess' : 'data: {"error":{"message":"cut"}}\n\n');
  if (typeof m === 'number' && m !== 200) return Response.json({error: {message: `loi ${m}`}}, {status: m});
  const text = m === 'rong' ? '' : `tu ${to}`;
  return to === 'oa'
    ? Response.json({choices: [{message: {content: text}, finish_reason: 'stop'}], usage: {prompt_tokens: 5, completion_tokens: 2}})
    : new Response(`data: ${JSON.stringify({choices: [{delta: {content: text}, finish_reason: 'stop'}], usage: {prompt_tokens: 5, completion_tokens: 2}})}\n\ndata: [DONE]\n\n`);
}) as typeof fetch;

const env = {OPENAI_API_KEY: 'a', RUNNINGHUB_API_KEY: 'b'} as Env;
const run = async (o: Mode, r: Mode, task: LlmTask = 'write', e = env) => {
  [oa, rh, calls] = [o, r, []];
  const res = await askLlm(e, task, {system: 's', user: 'u', ...(task === 'vision' && {imageUrl: 'data:x'})}).then(x => ({text: x.text, err: null}), err => ({text: '', err}));
  return {...res, path: calls.map(c => c.to).join('>'), body: calls[0]?.body, last: calls.at(-1)?.body};
};
let n = 0;
const is = (name: string, a: unknown, b: unknown) => (assert.deepEqual(a, b, name), n++);

let r = await run(502, 200);
is('RunningHub truoc, khong goi OpenAI', [r.text, r.path], ['tu rh', 'rh']);
is('viet loi: saver, medium, stream', [r.body.model, r.body.reasoning_effort, r.body.stream, r.body.service_tier], ['openai/gpt-6.2-sol-saver', 'medium', true, undefined]);
for (const t of ['analyze', 'direct'] as const) is(`${t}: low`, (await run(200, 200, t)).body.reasoning_effort, 'low');
r = await run(200, 200, 'vision');
is('soat anh: OpenAI truoc, gia thuong', [r.path, r.body.reasoning_effort, r.body.service_tier], ['oa', 'low', undefined]);
is('anh duoc gui kem', r.body.messages[1].content[1].image_url.url, 'data:x');
is('soat anh: OpenAI hong thi sang RunningHub', (await run(500, 200, 'vision')).path, 'oa>rh');
for (const m of [400, 402, 429, 500, 502, 401, 403, 'mang', 'dut', 'rong'] as Mode[]) {
  r = await run(200, m);
  is(`RunningHub ${m}: sang OpenAI`, [r.text, r.path], ['tu oa', 'rh>oa']);
}
is('du phong: cung model, medium, che do nhanh', [r.last.model, r.last.reasoning_effort, r.last.service_tier], ['gpt-6.2-sol', 'medium', 'priority']);
r = await run(200, 200, 'write', {RUNNINGHUB_API_KEY: 'b'} as Env);
is('thieu key OpenAI: dung RunningHub', [r.text, r.path], ['tu rh', 'rh']);
for (const [a, b, transient] of [[429, 502, true], [429, 402, true], [401, 502, true], ['mang', 'dut', true], ['rong', 502, true], [401, 402, false], ['rong', 'rong', false]] as [Mode, Mode, boolean][]) {
  r = await run(a, b);
  is(`${a} va ${b}: ${transient ? 'cho roi thu lai' : 'loi that'}`, isTransientLlm(r.err), transient);
}
const alive = setInterval(() => {}, 1000); // hen gio cua AbortSignal khong giu Node song
const real = AbortSignal.timeout;
AbortSignal.timeout = () => real.call(AbortSignal, 30);
r = await run(200, 'treo');
is('RunningHub treo: het gio thi sang OpenAI', [r.text, r.path], ['tu oa', 'rh>oa']);
r = await run('treo', 'treo');
is('ca hai treo: loi tam thoi', [r.path, isTransientLlm(r.err)], ['rh>oa', true]);
console.log(`llm: ${n}/${n} đạt`);
clearInterval(alive);
