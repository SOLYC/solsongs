import type {OrderView} from '../shared/catalog';
import {clipCostUsd, estimateCostUsd, MV_TIERS, planScenes, type MvScene, type MvView} from '../shared/mv';
import {getOrder, MOCK} from './api';

export async function getMv(id: string): Promise<MvView> {
  if (MOCK) return mockStory(id, await getOrder('demo'));
  const r = await fetch(`/api/mv/${id}`);
  if (!r.ok) throw new Error(`Lỗi ${r.status}`);
  return r.json();
}

// ── Gia lap: anh/clip that tu lan chay thu, xoay vong cho cac canh ──
const IMAGES = ['/mock/mv/s1.jpg', '/mock/mv/s2.jpg', '/mock/mv/s3.jpg', '/mock/mv/s4.jpg', '/mock/mv/s5.jpg'];
const CLIPS = ['/mock/mv/clip1.mp4', '/mock/mv/clip2.mp4'];

/** Gia lap 1 MV ke chuyen da dung xong. */
function mockStory(id: string, order: OrderView): MvView {
  const tier = 'amateur';
  const plan = planScenes(order.lyrics ?? [], order.takes[0]?.durationSec ?? 180, tier);
  const scenes: MvScene[] = plan.map((p, i) => {
    return {
      ...p,
      imageUrl: IMAGES[i % IMAGES.length],
      clipUrl: CLIPS[i % CLIPS.length],
      action: p.lines.length ? `Mẹ nhớ lại: ${p.lines[0].toLowerCase()}` : 'Cảnh mở: ngôi nhà ngói buổi sáng',
      function: ['setup: giới thiệu', 'mong muốn', 'trở ngại', 'bước ngoặt', 'kết: vỡ oà'][Math.min(4, Math.floor((i * 5) / plan.length))],
      camera: ['Wide, 24mm, eye level, slow dolly in', 'Medium, 35mm, handheld drift', 'Close-up, 85mm, static, rack focus'][i % 3],
      status: 'done',
    };
  });
  return {
    id,
    orderId: order.id,
    mode: 'story',
    tier,
    ratio: '9:16',
    take: 0,
    status: 'ready',
    scenes,
    costUsd: estimateCostUsd(plan, tier),
    error: null,
    sheets: [{label: `Nhân vật · ${order.recipient}`, url: IMAGES[0]}, {label: 'Bối cảnh 1', url: IMAGES[1]}],
    logline: 'Người con đi xa nhớ những buổi sáng bên mẹ, và quyết định về nhà đúng ngày sinh nhật mẹ.',
    spine: ['Con đi làm xa', 'Muốn về bên mẹ', 'Công việc giữ chân', 'Bức ảnh cũ nhắc nhớ', 'Về nhà ôm mẹ'],
    timing: 'measured',
    clipCostUsd: clipCostUsd(MV_TIERS[tier].resolution, plan),
  };
}
