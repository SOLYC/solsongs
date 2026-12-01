// Kiem tra gom beat thanh SQ (khong goi API): node --experimental-strip-types tools/sq_check.ts
import {checkGroups, greedyGroups} from '../src/worker/sq.ts';

const sec = ['Mở đầu', 'Verse', 'Verse', 'Verse', 'Verse', 'Chorus', 'Chorus', 'Chorus', 'Chorus', 'Outro', 'Outro', 'Kết'];
const lens = [9, 5.5, 6, 5, 6.5, 5, 5.5, 5, 6, 6, 7, 4];
let t = 0;
const beats = lens.map((l, i) => {
  const b = {start: t, end: t + l, section: sec[i]};
  t += l;
  return b;
});
const g = greedyGroups(beats);
console.log('greedy', JSON.stringify(g), g.map(([a, b]) => (beats[b].end - beats[a].start).toFixed(1)).join(' '));
console.log('greedy valid', checkGroups(g, beats));
console.log('gap invalid', checkGroups([[0, 2], [4, 11]], beats) === false);
console.log('too long invalid', checkGroups([[0, 5], [6, 11]], beats) === false);
console.log('ok valid', checkGroups([[0, 0], [1, 2], [3, 4], [5, 6], [7, 8], [9, 10], [11, 11]], beats));
console.log('last too long invalid', checkGroups([[0, 0], [1, 2], [3, 4], [5, 6], [7, 8], [9, 11]], beats) === false);
