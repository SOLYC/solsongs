// So ket qua cua tools/lyric_sync_bench.py: moi cach nghe can duoc bao nhieu cau (align.ts nhu tren worker),
// va moc dau cau lech nhau bao nhieu giua cac cach.
// node --experimental-strip-types tools/lyric_sync_compare.ts out/lyric-bench [report.json]
import {existsSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {alignLyrics, type LyricLine, type TimedWord} from '../src/worker/align.ts';

const dir = process.argv[2];
const METHODS = [
  ['oa_mix', 'OpenAI, bản phối'],
  ['oa_vocals', 'OpenAI, giọng tách'],
  ['cf_turbo_vocals', 'Cloudflare turbo, giọng tách'],
  ['cf_v1_vocals', 'Cloudflare whisper, giọng tách'],
] as const;

function wordsOf(raw: any): TimedWord[] {
  const r = raw.result ?? raw;
  const ws = r.words?.length ? r.words : (r.segments ?? []).flatMap((s: any) => s.words ?? []);
  return ws
    .map((w: any) => ({word: String(w.word ?? w.text ?? '').trim(), start: Number(w.start), end: Number(w.end)}))
    .filter((w: TimedWord) => w.word && Number.isFinite(w.start));
}

const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

const report: any[] = [];
for (const id of readdirSync(dir)) {
  const d = join(dir, id);
  if (!existsSync(join(d, 'order.json')) || !existsSync(join(d, 'oa_mix.json'))) continue;
  const order = JSON.parse(readFileSync(join(d, 'order.json'), 'utf8'));
  const duration = JSON.parse(readFileSync(join(d, 'oa_mix.json'), 'utf8')).duration;
  const lines: LyricLine[] = order.lyrics.flatMap((s: any) => s.lines.map((text: string) => ({section: s.name, text, chorus: s.kind === 'chorus'})));
  const res: Record<string, {measured: number; starts: (number | null)[]; elapsed: number | null; text: string}> = {};
  for (const [key] of METHODS) {
    const f = join(d, `${key}.json`);
    if (!existsSync(f)) continue;
    const raw = JSON.parse(readFileSync(f, 'utf8'));
    const timed = alignLyrics(lines, wordsOf(raw), duration);
    res[key] = {
      measured: timed ? timed.filter(l => l.measured).length : 0,
      starts: timed ? timed.map(l => (l.measured ? l.start : null)) : lines.map(() => null),
      elapsed: raw._elapsed ?? null,
      text: (raw.result ?? raw).text ?? '',
    };
  }
  // Lech moc dau cau so voi cac cach khac (chi cau ca 2 cach deu do duoc)
  const diff = (a: string, b: string) => {
    const xs: number[] = [];
    res[a]?.starts.forEach((s, i) => {
      const t = res[b]?.starts[i];
      if (s != null && t != null) xs.push(Math.abs(s - t));
    });
    return {n: xs.length, median: median(xs), within1s: xs.filter(x => x <= 1).length};
  };
  report.push({
    id,
    title: order.title,
    duration,
    lines: lines.length,
    methods: Object.fromEntries(Object.entries(res).map(([k, v]) => [k, {measured: v.measured, elapsed: v.elapsed}])),
    agree: {
      oaVocals_cfV1: diff('oa_vocals', 'cf_v1_vocals'),
      oaVocals_cfTurbo: diff('oa_vocals', 'cf_turbo_vocals'),
      oaVocals_oaMix: diff('oa_vocals', 'oa_mix'),
    },
    starts: Object.fromEntries(Object.entries(res).map(([k, v]) => [k, v.starts])),
    lineText: lines.map(l => l.text),
    transcripts: Object.fromEntries(Object.entries(res).map(([k, v]) => [k, v.text])),
  });
}

for (const r of report) {
  console.log(`\n${r.id}  ${r.title}  (${Math.round(r.duration)}s, ${r.lines} câu)`);
  for (const [key, label] of METHODS) {
    const m = r.methods[key];
    if (m) console.log(`  ${label.padEnd(32)} ${String(m.measured).padStart(2)}/${r.lines} câu   ${m.elapsed ?? '-'}s`);
  }
  for (const [k, v] of Object.entries(r.agree) as [string, any][]) {
    console.log(`  lệch ${k.padEnd(18)} ${v.n} câu chung, trung vị ${Number.isFinite(v.median) ? v.median.toFixed(2) : '-'}s, ≤1s: ${v.within1s}`);
  }
}
if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(report, null, 1));
