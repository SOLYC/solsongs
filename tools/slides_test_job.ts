// Tao thu muc job thu cho bo dung video anh (tools/modal/slides_render.py), khong goi API nao.
// node --experimental-strip-types tools/slides_test_job.ts <out-dir> [9:16|16:9] [gentle|lively|polaroid] [dur]
// Anh lay tu public/, nhac public/mock/take1.mp3, moc loi gia (moi cau 6 giay). Chep them thu muc fonts/ vao <out-dir>.
import {copyFileSync, mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {buildAss, planSegments, RATIO_SIZE, SLIDE_FPS, type SlideRatio, type SlideStyle} from '../src/shared/slideshow.ts';

const [out, ratio = '9:16', style = 'gentle', durArg = '60'] = process.argv.slice(2);
if (!out) throw new Error('thiếu thư mục ra');
const dur = Number(durArg);
mkdirSync(out, {recursive: true});
const src = [
  'public/mock/cover1.jpg', 'public/home/canh-1.jpg', 'public/mock/mv/s1.jpg', 'public/home/canh-2.jpg',
  'public/reports/mv-cam-test-2026-12-01/media/0.jpg', 'public/mock/cover2.jpg', 'public/home/canh-3.jpg', 'public/mock/mv/s3.jpg',
];
const photos = src.map((p, i) => {
  copyFileSync(p, join(out, `p${i}.jpg`));
  return {file: `p${i}.jpg`, w: 0, h: 0, fx: 0.5, fy: 0.38};
});
copyFileSync('public/mock/take1.mp3', join(out, 'audio.mp3'));
const words = (text: string, start: number, end: number) => {
  const ws = text.split(' ');
  const step = (end - start) / ws.length;
  return ws.map((w, i) => ({w, start: start + i * step, end: start + (i + 1) * step}));
};
const texts = ['Bát cháo ấm đêm nào mẹ nấu', 'Con về nhà mẹ vẫn chờ', 'Ngoài hiên mưa rơi lất phất', 'Tay mẹ gầy mà thương vô bờ',
  'Mẹ ơi con đã lớn khôn', 'Mà lòng vẫn nhỏ như xưa', 'Chiều nay con về bên mẹ', 'Nghe lời ru ngày xưa'];
const lines = texts.map((text, i) => {
  const start = 6 + i * 6.5;
  return {section: 'Verse', text, start, end: start + 4.5, words: words(text, start, start + 4.5)};
}).filter(l => l.end < dur);
const timing = {measured: true, lines};
const segments = planSegments(photos.length, lines.map(l => l.start), dur);
const [W, H] = RATIO_SIZE[ratio as SlideRatio];
writeFileSync(join(out, 'subs.ass'), buildAss({ratio: ratio as SlideRatio, title: 'Bát Cháo Ấm Đêm Nào', forLine: 'Dành tặng mẹ Lan · từ Mai', timing, lyrics: true, dur}));
writeFileSync(join(out, 'plan.json'), JSON.stringify({W, H, fps: SLIDE_FPS, dur, style: style as SlideStyle, photos, segments, audio: 'audio.mp3', ass: 'subs.ass'}, null, 1));
console.log(segments.map(s => `${s.photo}:${s.start.toFixed(1)}-${s.end.toFixed(1)}`).join('  '));
