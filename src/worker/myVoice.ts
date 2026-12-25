// "Giong cua toi": doi giong ca si AI (Suno) sang giong khach bang Seed-VC chay tren Modal (tools/modal/svc_app.py).
// Moi ban: tach giong (RunningHub mureka-ai/stem-song) -> Modal doi giong + tron lai voi beat -> ghi de file nhac.
// Ban ca si AI goc giu o audio/<id>/<n>s de khach so. Doi giong loi thi giu ban goc (khong lam hong don).
// Trang thai luu KV voicejob/<orderId>; buoc nay chay trong advance() (stage 'voice') va cron.
import {adoptStemZip, submitStem} from './lyricSync';
import type {Env} from './pipeline';
import {logFail, logSpend} from './spend';
import {costOf, isFailure, isSuccess, queryTask, uploadMedia} from './runninghub';

const SAMPLE_TTL_SEC = 30 * 86400;
const JOB_TTL_SEC = 7 * 86400;
/** Mau giong toi da 8 MB (45 giay webm/m4a chi vai tram KB). */
export const SAMPLE_MAX_BYTES = 8 * 1024 * 1024;
/** Ca buoc doi giong (tach giong + Modal) qua thoi gian nay thi bo, dung ban ca si AI. */
const VOICE_TIMEOUT_MS = 12 * 60_000;
const SVC_TIMEOUT_MS = 30_000;

const sampleKey = (id: string) => `vsample/${id}`;
const jobKey = (orderId: string) => `voicejob/${orderId}`;

type TakeJob = {status: 'stem' | 'svc' | 'done' | 'failed'; stemTask?: string; stemTries?: number; zipUrl?: string; callId?: string; error?: string};
/** RunningHub hay bao qua tai khi tach giong: gui lai toi da 1 lan. */
const MAX_STEM_TRIES = 2;
export type VoiceJob = {startedAt: number; refUrl: string; takes: TakeJob[]; costUsd: number};

export const svcConfigured = (env: Env) => !!(env.SVC_URL && env.SVC_TOKEN);

/** Luu mau giong khach vua thu, tra id. */
export async function saveSample(env: Env, bytes: ArrayBuffer, contentType: string): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '').slice(0, 8);
  await env.BLOBS.put(sampleKey(id), bytes, {expirationTtl: SAMPLE_TTL_SEC, metadata: {contentType}});
  return id;
}

export async function hasSample(env: Env, id: string) {
  return (await env.BLOBS.list({prefix: sampleKey(id), limit: 1})).keys.length > 0;
}

const EXT: Record<string, string> = {'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav'};

/** Bat dau: dua mau giong len RunningHub (link https de Modal tai) va gui tach giong tung ban. */
export async function startVoiceJob(env: Env, orderId: string, sample: string, takeCount: number): Promise<VoiceJob> {
  const s = await env.BLOBS.getWithMetadata<{contentType?: string}>(sampleKey(sample), 'arrayBuffer');
  if (!s.value) throw new Error('Mẫu giọng đã hết hạn');
  const mime = (s.metadata?.contentType ?? 'audio/webm').split(';')[0];
  const refUrl = await uploadMedia(env.RUNNINGHUB_API_KEY, s.value, mime, `voice.${EXT[mime] ?? 'webm'}`);
  const takes: TakeJob[] = [];
  for (let i = 0; i < takeCount; i++) {
    try {
      takes.push({status: 'stem', stemTask: await submitStem(env, orderId, String(i))});
    } catch (e) {
      takes.push({status: 'failed', error: `Tách giọng: ${msg(e)}`});
    }
  }
  const job: VoiceJob = {startedAt: Date.now(), refUrl, takes, costUsd: 0};
  await saveJob(env, orderId, job);
  return job;
}

export const getVoiceJob = (env: Env, orderId: string) => env.BLOBS.get<VoiceJob>(jobKey(orderId), 'json');

const saveJob = (env: Env, orderId: string, job: VoiceJob) => env.BLOBS.put(jobKey(orderId), JSON.stringify(job), {expirationTtl: JOB_TTL_SEC});

/** Tien them 1 buoc cho moi ban. Tra true khi moi ban da xong hoac loi. */
export async function stepVoiceJob(env: Env, orderId: string, job: VoiceJob): Promise<boolean> {
  const late = Date.now() - job.startedAt > VOICE_TIMEOUT_MS;
  for (let i = 0; i < job.takes.length; i++) {
    const t = job.takes[i];
    if (t.status === 'done' || t.status === 'failed') continue;
    if (late) {
      job.takes[i] = {...t, status: 'failed', error: 'Quá thời gian'};
      continue;
    }
    try {
      if (t.status === 'stem') {
        const res = await queryTask(env.RUNNINGHUB_API_KEY, t.stemTask!);
        if (isFailure(res.status)) {
          await logFail(env, 'runninghub', 'voice', new Error(res.errorMessage || res.status), Date.now() - job.startedAt);
          if ((t.stemTries ?? 1) < MAX_STEM_TRIES) {
            job.takes[i] = {...t, stemTask: await submitStem(env, orderId, String(i)), stemTries: (t.stemTries ?? 1) + 1};
            continue;
          }
          throw new Error(`Tách giọng lỗi: ${res.errorMessage || res.status}`);
        }
        if (!isSuccess(res.status)) continue;
        job.costUsd += costOf(res);
        await logSpend(env, 'runninghub', 'voice', costOf(res), undefined, Date.now() - job.startedAt);
        const zipUrl = (res.results ?? []).map(r => r.url || r.outputUrl).find(Boolean);
        if (!zipUrl) throw new Error('Tách giọng không trả file');
        // Doi giong giu nguyen nhip: moc loi va nhac nen karaoke dung luon zip nay, khoi tach lai
        await adoptStemZip(env, orderId, String(i), zipUrl);
        const callId = await svcSubmit(env, {zipUrl, refUrl: job.refUrl, semitone: 0, returnVocals: false, mixer: 2});
        job.takes[i] = {...t, status: 'svc', zipUrl, callId};
      } else {
        const r = await svcResult(env, t.callId!);
        if (r.state === 'running') continue;
        if (r.state === 'failed') throw new Error(`Đổi giọng lỗi: ${r.error}`);
        const key = `audio/${orderId}/${i}`;
        // Giu ban ca si AI goc (chi chep lan dau) truoc khi ghi de
        const orig = await env.BLOBS.getWithMetadata<{contentType?: string}>(key, 'arrayBuffer');
        if (orig.value && !(await env.BLOBS.get(`${key}s`, 'arrayBuffer'))) {
          await env.BLOBS.put(`${key}s`, orig.value, {metadata: {contentType: orig.metadata?.contentType ?? 'audio/mpeg'}});
        }
        await env.BLOBS.put(key, r.mp3, {metadata: {contentType: 'audio/mpeg'}});
        job.takes[i] = {status: 'done', zipUrl: t.zipUrl};
      }
    } catch (e) {
      job.takes[i] = {...t, status: 'failed', error: msg(e)};
    }
  }
  await saveJob(env, orderId, job);
  return job.takes.every(t => t.status === 'done' || t.status === 'failed');
}

async function svcSubmit(env: Env, body: Record<string, unknown>): Promise<string> {
  const r = await fetch(`${env.SVC_URL}/submit`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Authorization: `Bearer ${env.SVC_TOKEN}`},
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(SVC_TIMEOUT_MS),
  });
  const data: any = await r.json().catch(() => ({}));
  if (!r.ok || !data.callId) throw new Error(`Đổi giọng: ${data.error || data.detail || r.status}`);
  return String(data.callId);
}

type SvcResult = {state: 'running'} | {state: 'failed'; error: string} | {state: 'done'; mp3: Uint8Array};

async function svcResult(env: Env, callId: string): Promise<SvcResult> {
  const r = await fetch(`${env.SVC_URL}/result/${encodeURIComponent(callId)}`, {
    headers: {Authorization: `Bearer ${env.SVC_TOKEN}`},
    signal: AbortSignal.timeout(SVC_TIMEOUT_MS),
  });
  if (r.status === 202) return {state: 'running'};
  const data: any = await r.json().catch(() => ({}));
  if (r.status === 200 && data.status === 'done' && typeof data.mix === 'string') {
    return {state: 'done', mp3: Uint8Array.from(atob(data.mix), ch => ch.charCodeAt(0))};
  }
  if (r.status >= 500 || data.status === 'failed') return {state: 'failed', error: String(data.error || r.status).slice(0, 200)};
  throw new Error(`Đổi giọng trả ${r.status}`);
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);
