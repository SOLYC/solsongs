import type {LyricSection} from './catalog';

/**
 * Kieu dung MV. Moi MV moi deu la 'story': pipeline theo workflow CAM V1.1 (ref/CAM_CREATIVE_AI_MV_PIPELINE_V1_1):
 * moc loi Whisper, kich ban + chia SQ 5-15s, asset master (nhan vat/boi canh/dao cu), 1 keyframe moi SQ,
 * duyet storyboard roi moi quay bang Seedance 2.5. 'hybrid' va 'full' la pipeline cu da go, chi con de xem lai MV cu.
 */
export type MvMode = 'hybrid' | 'full' | 'story';
export type MvRatio = '9:16' | '16:9';

/** Ba muc MV ban cho khach, theo ref/solsongs-v1.6.1.html. Cung pipeline, cung Seedance 2.5, khac do phan giai. */
export type MvTier = 'amateur' | 'pro' | 'cinematic';

/** Do phan giai goc cua Seedance 2.5 (khong upscale). */
export type VideoResolution = '480p' | '720p' | 'native1080p';

export const MV_TIERS: Record<MvTier, {label: string; price: number; resolution: VideoResolution; description: string}> = {
  amateur: {
    label: 'Amateur',
    price: 299_000,
    resolution: '480p',
    description: 'MV kể chuyện theo bài hát, nhân vật và bối cảnh nhất quán, duyệt storyboard trước khi quay. Video Seedance 2.5, 480p.',
  },
  pro: {
    label: 'Pro',
    price: 1_000_000,
    resolution: '720p',
    description: 'MV kể chuyện như Amateur, video Seedance 2.5 độ phân giải 720p.',
  },
  cinematic: {
    label: 'Cinematic',
    price: 2_500_000,
    resolution: 'native1080p',
    description: 'MV kể chuyện như Pro, video Seedance 2.5 độ phân giải 1080p gốc.',
  },
};

export const isMvTier = (v: string | null): v is MvTier => !!v && v in MV_TIERS;

/**
 * Gia RunningHub (USD). Seedance 2.5 tinh theo token (~$13.4 / 1 trieu token, ~9.700 token moi giay 480p):
 * 480p do that 2026-12-01 ($0.52 cho clip 4s, 38.830 token). 720p va 1080p suy theo so diem anh, CHUA do that.
 */
export const MV_COST = {
  image: 0.04, // Seedream 5.5 + phi anh tham chieu, do that 2026-11-22
  sheets: 5, // uoc tinh so anh master (nhan vat, boi canh, dao cu)
  perSec: {'480p': 0.13, '720p': 0.29, native1080p: 0.66} as Record<VideoResolution, number>,
};

/** Seedance 2.5 quay 4-30s; SQ cua CAM 5-15s. */
export const CLIP_MIN = 4;
export const CLIP_MAX = 30;
/** Do dai SQ khi xem truoc (truoc khi AI chia that). */
const SQ_TARGET = 10;
const SQ_MAX = 15;

export type SceneKind = 'clip' | 'still';
/** 'framed': da co khung dau (va khung cuoi), cho duyet storyboard roi moi quay clip. */
export type SceneStatus = 'pending' | 'image' | 'framed' | 'clip' | 'done' | 'failed';

export type MvScene = {
  idx: number;
  start: number;
  end: number;
  section: string;
  lines: string[];
  kind: SceneKind;
  /** So giay clip quay (0 voi canh anh). */
  clipSec: number;
  imageUrl: string | null;
  clipUrl: string | null;
  status: SceneStatus;
  /** Khung cuoi cua canh: clip ket thuc o day, canh dai hon clip thi dung o khung nay. */
  endImageUrl?: string | null;
  /** Chi dao dien xuat bang tieng Viet cho storyboard. */
  action?: string;
  /** Ma SQ (SQ_001...), chuc nang kich tinh va may quay cua SQ. */
  sqId?: string;
  function?: string;
  camera?: string;
  /** Moc [bat dau, ket thuc] tung cau trong canh (do bang Whisper). Khong co thi chia deu canh. */
  lineTimes?: [number, number][];
};

export type MvView = {
  id: string;
  orderId: string;
  mode: MvMode;
  /** Muc MV khach chon (MV cu truoc khi co muc thi null). */
  tier: MvTier | null;
  ratio: MvRatio;
  take: number;
  /** 'review': storyboard xong, cho khach duyet roi moi quay clip. */
  status: 'running' | 'review' | 'ready' | 'failed';
  scenes: MvScene[];
  costUsd: number;
  error: string | null;
  /** Anh nhan vat va boi canh dung lam tham chieu. */
  sheets?: {label: string; url: string}[];
  /** Cau tom tat cau chuyen. */
  logline?: string | null;
  /** Truc chuyen: setup -> desire -> obstacle -> reversal -> payoff. */
  spine?: string[] | null;
  /** Moc loi do tu giong hat hay uoc luong. */
  timing?: 'measured' | 'estimated' | null;
  /** Chi phi quay clip uoc tinh (USD), hien o buoc duyet. */
  clipCostUsd?: number;
};

/** So giay Seedance quay cho 1 SQ: lam tron len, 4-30s. Phan du cat khi ghep. */
export function renderSeconds(sqSec: number) {
  return Math.min(CLIP_MAX, Math.max(CLIP_MIN, Math.ceil(sqSec - 0.05)));
}

/** Chi phi quay clip (USD) cho cac SQ. */
export function clipCostUsd(res: VideoResolution, scenes: {kind: SceneKind; clipSec: number}[]) {
  return scenes.filter(s => s.kind === 'clip').reduce((sum, s) => sum + s.clipSec * MV_COST.perSec[res], 0);
}

/** Chi phi AI uoc tinh (USD): cac master + 1 keyframe moi SQ + clip. */
export function estimateCostUsd(scenes: {kind: SceneKind; clipSec: number}[], tier: MvTier) {
  return clipCostUsd(MV_TIERS[tier].resolution, scenes) + (scenes.length + MV_COST.sheets) * MV_COST.image;
}

/**
 * SQ du kien truoc khi dung (xem truoc o Xuong MV va che do gia lap). Moc loi uoc luong:
 * giong hat chiem khoang 8%..94% bai, cac cau chia theo so chu, gom cau lien tiep cung doan thanh SQ ~10s (toi da 15s).
 * Ban that do moc bang Whisper va de AI chia SQ theo kich tinh (src/worker/mvStory.ts).
 */
export function planScenes(lyrics: LyricSection[], durationSec: number, _tier?: MvTier): Omit<MvScene, 'imageUrl' | 'clipUrl' | 'status'>[] {
  const lines = lyrics.flatMap(s => s.lines.map(text => ({text, section: s.name})));
  const vStart = durationSec * 0.08;
  const vEnd = durationSec * 0.94;
  const weights = lines.map(l => Math.max(3, l.text.split(/\s+/).length));
  const total = weights.reduce((a, b) => a + b, 0);
  type Raw = {start: number; end: number; section: string; lines: string[]};
  const beats: Raw[] = [{start: 0, end: vStart, section: 'Mở đầu', lines: []}];
  let t = vStart;
  lines.forEach((l, i) => {
    const dur = ((vEnd - vStart) * weights[i]) / total;
    beats.push({start: t, end: t + dur, section: l.section, lines: [l.text]});
    t += dur;
  });
  beats.push({start: vEnd, end: durationSec, section: 'Kết', lines: []});

  const out: Raw[] = [];
  for (const b of beats) {
    const cur = out[out.length - 1];
    const fits = cur && b.end - cur.start <= SQ_MAX && (cur.end - cur.start < SQ_TARGET || b.end - b.start < 3);
    const sameSection = cur && (cur.section === b.section || !cur.lines.length || !b.lines.length);
    if (cur && fits && sameSection) {
      cur.end = b.end;
      cur.lines.push(...b.lines);
      if (!cur.lines.length || cur.section === 'Mở đầu') cur.section = b.lines.length ? b.section : cur.section;
    } else out.push({...b, lines: [...b.lines]});
  }
  return out.map((r, idx) => ({
    idx, start: r.start, end: r.end, section: r.section, lines: r.lines, kind: 'clip' as const, clipSec: renderSeconds(r.end - r.start),
    sqId: `SQ_${String(idx + 1).padStart(3, '0')}`,
  }));
}
