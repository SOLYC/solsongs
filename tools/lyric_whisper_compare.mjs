// Helper of lyric_whisper_bench.py: align every transcript with the worker's own code and compare timings.
// stdin: [{take, no, row, stored, wav (base64) | null, heard: {name: {words, sec}}}]; stdout: JSON.
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';

const {outputFiles} = await build({
  stdin: {
    contents: `export {alignLyrics} from './src/worker/align'; export {voiceFromWav} from './src/worker/voice'; export {linesOf} from './src/worker/timing';`,
    resolveDir: process.cwd(), loader: 'ts',
  },
  bundle: true, write: false, format: 'esm', platform: 'neutral', external: ['cloudflare:sockets', 'cloudflare:*', 'node:*'], logLevel: 'error',
});
const {alignLyrics, voiceFromWav, linesOf} = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

// Same as lyricsOf in pipeline.ts (importing it pulls in cloudflare:sockets)
function lyricsOf(row, take) {
  const base = JSON.parse(row.lyrics).sections;
  const round = /^\d+$/.test(take) ? (JSON.parse(row.takes)[Number(take)]?.round ?? 0) : 0;
  if (!round) return base;
  return JSON.parse(row.regens ?? '[]').filter(x => x.status === 'ready')[round - 1]?.lyrics?.sections ?? base;
}

const at = (xs, q) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * q))] : 0);
/** Pair measured lines of two results in order (the same chorus text can appear twice). */
function compare(a, b) {
  const used = new Set();
  const line = [];
  const word = [];
  let from = 0;
  for (const x of a) {
    const j = b.findIndex((y, i) => i >= from && !used.has(i) && y.text === x.text && y.i === x.i);
    if (j < 0) continue;
    used.add(j);
    from = j + 1;
    const y = b[j];
    if (!x.measured || !y.measured) continue;
    line.push(Math.abs(x.start - y.start));
    x.words?.forEach((w, k) => y.words?.[k] && word.push(Math.abs(w.start - y.words[k].start)));
  }
  return {lines: line.length, lineMed: at(line, 0.5), lineP90: at(line, 0.9), lineFar: line.filter(d => d > 0.5).length, words: word.length, wordMed: at(word, 0.5), wordP90: at(word, 0.9), wordFar: word.filter(d => d > 0.3).length / (word.length || 1)};
}

const out = JSON.parse(readFileSync(0, 'utf8')).map(s => {
  const lines = linesOf(lyricsOf(s.row, s.no)).map((l, i) => ({...l, i}));
  const hint = lines.map(l => l.text).join('\n');
  if (!s.wav) return {hint};
  const wav = new Uint8Array(Buffer.from(s.wav, 'base64'));
  const voice = voiceFromWav(wav);
  const duration = (wav.length - 44) / 32000;
  const timed = Object.fromEntries(Object.entries(s.heard).map(([k, h]) => [k, alignLyrics(lines, h.words, duration, voice) ?? []]));
  // The timing stored by the live pipeline has no line index: match it by order of appearance
  let p = 0;
  const stored = (s.stored ?? []).map(l => {
    const i = lines.findIndex((x, n) => n >= p && x.text === l.text);
    if (i >= 0) p = i + 1;
    return {...l, i};
  });
  const ref = timed['whisper1+pieces']?.filter(l => l.measured).length > (timed.whisper1 ?? []).filter(l => l.measured).length ? timed['whisper1+pieces'] : timed.whisper1;
  const methods = Object.fromEntries(Object.entries(timed).map(([k, t]) => {
    const measured = t.filter(l => l.measured).length;
    return [k, {measured, kept: t.length, ratio: t.length ? measured / t.length : 0, sec: s.heard[k].sec, load: s.heard[k].load, heard: s.heard[k].words.length, ...(ref && k !== 'whisper1' ? {vs: compare(t, ref)} : {})}];
  }));
  return {take: s.take, duration, lines: lines.length, pieces: voice.pieces(), methods, storedVsWhisper1: ref && stored.length ? compare(stored, ref) : null};
});
process.stdout.write(JSON.stringify(out));
