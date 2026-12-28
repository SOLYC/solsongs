// API "Video ban hat" phia trinh duyet + gia lap cho ?mock=1 (khong goi AI, khong ton tien).
import {SING_RESHOOTS, type SingStage, type SingView} from '../shared/singVideo';
import {MOCK, ownerTokenOf} from './api';

async function call(id: string, method: string, path = '', body?: BodyInit, type = 'application/json'): Promise<SingView> {
  const r = await fetch(`/api/orders/${id}/sing${path}`, {method, headers: {'X-Order-Token': ownerTokenOf(id), ...(body ? {'Content-Type': type} : {})}, body});
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as {error?: string} | null)?.error ?? `Lỗi ${r.status}`);
  return r.json();
}

export const getSing = (id: string) => (MOCK ? mock(id) : call(id, 'GET'));
export const sendSingPhoto = (id: string, blob: Blob) => (MOCK ? mock(id, s => {
  s.photo = URL.createObjectURL(blob);
  s.confirmed = false;
}) : call(id, 'POST', '/photo', blob, 'image/jpeg'));
export const confirmPhoto = (id: string, keepPhoto: boolean) => (MOCK ? mock(id, s => {
  s.confirmed = true;
}) : call(id, 'POST', '/confirm', JSON.stringify({consent: true, adult: true, keepPhoto})));
export const saveSing = (id: string, patch: {studio?: string; onShare?: boolean}) => (MOCK ? mock(id, s => Object.assign(s, patch)) : call(id, 'PUT', '', JSON.stringify(patch)));
export const shootSing = (id: string, o: {start: number; dur: number}) => (MOCK ? mock(id, s => {
  s.shootAt = Date.now();
  s.start = o.start;
}) : call(id, 'POST', '/shoot', JSON.stringify(o)));
export const reshootSing = (id: string, cam: number) => (MOCK ? mock(id, s => {
  s.shootAt = Date.now();
  s.reshoots++;
}) : call(id, 'POST', '/reshoot', JSON.stringify({cam})));
export const deleteSing = (id: string) => (MOCK ? mock(id, s => Object.assign(s, {photo: null, confirmed: false, shootAt: 0, deleted: true, onShare: false})) : call(id, 'DELETE'));

// ── Gia lap ──
type M = {photo: string | null; confirmed: boolean; studio: string; shootAt: number; start: number; reshoots: number; onShare: boolean; deleted: boolean};
const mocks = new Map<string, M>();
const STEPS: [number, SingStage][] = [[1500, 'timing'], [2500, 'prep'], [9000, 'shoot'], [11000, 'join'], [12000, 'save']];
async function mock(id: string, act?: (s: M) => void): Promise<SingView> {
  await new Promise(r => setTimeout(r, 200));
  const s = mocks.get(id) ?? {photo: null, confirmed: false, studio: 'ngay_cua_me', shootAt: 0, start: 0, reshoots: 0, onShare: false, deleted: false};
  mocks.set(id, s);
  act?.(s);
  const t = Date.now() - s.shootAt;
  const stage = s.shootAt ? (STEPS.find(([until]) => t < until)?.[1] ?? 'ready') : null;
  return {
    photoUrl: s.photo, confirmed: s.confirmed,
    // ?clash=1: xem canh bao giong hat khac anh
    clash: s.photo && new URLSearchParams(location.search).has('clash') ? {song: 'female', photo: 'male'} : null,
    studio: s.studio, onShare: s.onShare, deleted: s.deleted, reshootsLeft: SING_RESHOOTS - s.reshoots,
    range: s.shootAt ? {start: s.start, end: s.start + 40} : null,
    shoot: stage && {stage, startedAt: s.shootAt, retrying: false, error: null, shot: Math.min(1, Math.max(0, (t - 2500) / 6500)), cams: [4000, 6500, 9000].map(x => (t > x ? 'done' : stage === 'shoot' ? 'run' : 'wait'))},
    video: stage === 'ready' || (s.reshoots && s.shootAt) ? {url: '/mock/sing.mp4', downloadUrl: '/mock/sing.mp4', dur: 40, size: 24_000_000, height: 720} : null,
  };
}
