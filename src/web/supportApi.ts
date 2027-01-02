// API tro ly ho tro (src/worker/supportChat.ts). ?mock=1: cau tra loi mau, khong goi server.
import type {ComposeAsk, ReadResult, StoryResult} from '../shared/compose';
import {type ClaimPrefill, SUPPORT_DAILY, type SupportMeta, type SupportMsg, type SupportThread} from '../shared/support';
import {MOCK} from './api';

const PREFILL_KEY = 'solsongs_claim_prefill';
/** Noi dung dien san di qua bo nho cua tab, khong nam tren dia chi trang. */
export function savePrefill(p?: ClaimPrefill) {
  try {
    if (p) sessionStorage.setItem(PREFILL_KEY, JSON.stringify(p));
    else sessionStorage.removeItem(PREFILL_KEY);
  } catch { /* trinh duyet chan luu */ }
}
export function readPrefill(): ClaimPrefill | null {
  try {
    return JSON.parse(sessionStorage.getItem(PREFILL_KEY) ?? 'null') as ClaimPrefill | null;
  } catch {
    return null;
  }
}

async function call<T = SupportThread>(body?: object, path = ''): Promise<T> {
  const r = await fetch(`/api/support${path}`, body && {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const j = (await r.json().catch(() => null)) as (T & {error?: string; limit?: boolean}) | null;
  if (!r.ok || !j) throw Object.assign(new Error(j?.error ?? `Lỗi ${r.status}`), {limit: !!j?.limit});
  return j;
}

export const getSupport = (): Promise<SupportThread> => (MOCK ? Promise.resolve({messages: [], left: SUPPORT_DAILY.guest}) : call());
export const askSupport = (text: string, signedIn: boolean): Promise<SupportThread> => (MOCK ? mockAsk(text, signedIn) : call({text}));

/** Loi noi thanh chu. `told`: cau bao loi cua may chu, hien thang cho khach. */
export async function hearSupport(audio: Blob): Promise<{text: string}> {
  if (MOCK) return new Promise(r => setTimeout(() => r({text: 'Mẹ dậy từ bốn giờ sáng đi chợ, tối về vẫn để phần cơm cho mình.'}), 900));
  const r = await fetch('/api/support/hear', {method: 'POST', headers: {'Content-Type': audio.type}, body: audio, signal: AbortSignal.timeout(40_000)});
  const j = (await r.json().catch(() => null)) as {text?: string; error?: string} | null;
  if (!r.ok || typeof j?.text !== 'string') throw Object.assign(new Error(j?.error ?? `Lỗi ${r.status}`), {told: !!j?.error});
  return {text: j.text};
}

/** Tao bai trong khung chat: doc cau khach go, hoi them ve ky niem, goi y huong bai. */
export const askCompose = (b: ComposeAsk): Promise<ReadResult | StoryResult> => (MOCK ? mockCompose(b) : call(b, '/compose'));

async function mockCompose(b: ComposeAsk): Promise<ReadResult | StoryResult> {
  await new Promise(r => setTimeout(r, 900));
  if (b.do === 'read') return {intent: b.text.includes('?') ? 'question' : 'answer', set: b.step === 'who' ? {rel: 'me', occ: 'sinh_nhat'} : b.step === 'adr' ? {you: 'mẹ', me: 'con'} : b.step === 'name' ? {name: b.text.slice(0, 40)} : {}, story: b.step === 'mem' || b.step === 'angle', pick: 0, wish: ''};
  if (!b.now && !b.draft.asked.length) return {lead: '', question: 'Mẹ dậy từ 4 giờ mà tối vẫn để phần cơm cho bạn. Lúc mở nồi cơm ra, bạn nhớ nhất điều gì?', ideas: []};
  return {lead: 'Câu “mẹ ăn rồi” nên có trong bài hát. Bạn thích hướng nào?', question: '', ideas: [
    {title: 'Mẹ ăn rồi', idea: 'Lớn lên con mới hiểu vì sao mẹ hay nói câu ấy.', genre: 'ballad', mood: 'cam_dong'},
    {title: 'Bốn giờ sáng', idea: 'Một ngày của mẹ, từ phiên chợ sớm đến nồi cơm tối.', genre: 'acoustic', mood: 'hoai_niem'},
    {title: 'Mời mẹ bữa cơm', idea: 'Lần này con nấu, và mời mẹ ăn trước.', genre: 'pop', mood: 'vui_tuoi'}]};
}

async function mockAsk(text: string, signedIn: boolean): Promise<SupportThread> {
  await new Promise(r => setTimeout(r, 900));
  const guest: Record<string, [string, SupportMeta?]> = {
    'Giá thế nào?': ['Gói cơ bản là 149.000₫ mỗi bài: nghe trọn bài, thêm 2 lượt tạo lại và có link để tặng. Bạn được nghe thử miễn phí trước nhé.'],
    'Người nhận có cần tải app không?': ['Không cần bạn nhé. Người nhận chỉ cần mở link là nghe được.'],
    'Kiểm tra đơn của tôi': ['Bạn đăng nhập bằng email đã dùng để tạo bài nhé, rồi mình xem đơn cho bạn.', {acts: [{kind: 'login', label: 'Đăng nhập'}]}],
  };
  const paid: [string, SupportMeta] = ['Tiền đã về Solsong nhưng gói chưa mở, đây là lỗi phía Solsong. Bạn đừng trả thêm; bấm nút bên dưới để gửi nhân viên kiểm tra nhé.', {
    card: {label: 'GIAO DỊCH · SSMOCK01', title: 'Gửi vợ yêu', rows: [['Gói', 'Cơ bản'], ['Số tiền', '149.000₫'], ['Thanh toán', '14:24 28/12/2026']], status: {tone: 'bad', text: 'Đã thu, chưa mở gói'}},
    acts: [{kind: 'claim', label: 'Gửi khiếu nại'}],
    claim: {issue: 'Đã thanh toán nhưng bài chưa mở khoá', orderId: '', description: `${text}\n\nGiao dịch SSMOCK01: gói Cơ bản cho bài “Gửi vợ yêu”, số tiền 149.000₫.`},
  }];
  const [reply, meta] = guest[text] ?? (signedIn ? paid : ['(Bản mẫu chỉ trả lời các câu gợi ý.)']);
  const at = Date.now();
  const messages: SupportMsg[] = [{id: `${at}a`, mine: true, text, at}, {id: `${at}b`, mine: false, text: reply, at, ...meta}];
  return {messages, left: 9};
}
