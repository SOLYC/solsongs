// Khach noi trong khung chat: doi ban thu thanh chu (gpt-transcribe) roi tra ve o go, khach xem lai moi gui.
// Khong luu ban thu, khong ghi noi dung ra log. Do dac: docs/research/voice-chat.md
import {HEAR_MAX_BYTES, HEAR_SEC} from '../shared/hear';
import {transcribeSpeech} from './openai';
import type {Env} from './pipeline';
import {logFail, logSpend} from './spend';
import {SupportError, takeTurn, type Who} from './supportChat';

/** Luot noi moi ngay, tinh rieng voi cau hoi. Mot luot la toi da 2 phut. */
export const HEAR_DAILY = {user: 60, guest: 20, ip: 120};
/** USD moi phut, tinh theo so giay OpenAI bao ve. */
const USD_PER_MIN = 0.0045;
const LIMIT = 'Hôm nay bạn đã nói hết lượt. Bạn gõ tiếp giúp mình nhé.';
/** Duoi file phai dung voi noi dung, sai thi OpenAI tu choi. */
const EXT: Record<string, string> = {'audio/webm': 'webm', 'video/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'mp4', 'video/mp4': 'mp4', 'audio/x-m4a': 'm4a'};

/** Ten rieng hay cau tra loi ngan: bo dau cham may tu them. */
const tidy = (s: string) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length <= 40 ? t.replace(/^([^.!?…]+)\.$/, '$1') : t;
};

export async function hear(env: Env, w: Who, audio: ArrayBuffer, type: string): Promise<{text: string}> {
  const mime = type.split(';')[0].trim().toLowerCase();
  if (!EXT[mime] || !audio.byteLength || audio.byteLength > HEAR_MAX_BYTES) throw new SupportError('Bản thu không dùng được.', 400);
  const turn = await takeTurn(env, w, 'noi:', HEAR_DAILY, LIMIT);
  const t0 = Date.now();
  try {
    const r = await transcribeSpeech(env.OPENAI_API_KEY ?? '', audio, mime, `noi.${EXT[mime]}`);
    await logSpend(env, 'openai', 'hear', (r.seconds / 60) * USD_PER_MIN, undefined, Date.now() - t0);
    // Trinh duyet da tu dung dung gio; ban thu dai hon la goi thang vao API: tru them luot theo do dai
    const extra = Math.floor(r.seconds / (HEAR_SEC.story + 5));
    if (extra) await turn.add(extra);
    return {text: tidy(r.text)};
  } catch (e) {
    await turn.giveBack();
    await logFail(env, 'openai', 'hear', e, Date.now() - t0);
    throw new SupportError('Mình chưa nghe được lúc này. Bạn thử lại hoặc gõ giúp nhé.', 502);
  }
}
