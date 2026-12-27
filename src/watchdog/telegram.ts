// Goi Telegram Bot API. Token nam trong duong dan nen khong bao gio ghi dia chi hay loi goc vao log.
export type TgResult = {ok: boolean; result?: any; error_code?: number; parameters?: {migrate_to_chat_id?: number; retry_after?: number}};

export async function tg(token: string, method: string, body: Record<string, unknown>): Promise<TgResult> {
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
    });
    const j = (await r.json()) as TgResult;
    if (!j.ok) console.error(`telegram ${method}: ${j.error_code}`);
    return j;
  } catch {
    console.error(`telegram ${method}: khong goi duoc`);
    return {ok: false};
  }
}

/** Ma Telegram gui kem moi lan goi vao worker (header X-Telegram-Bot-Api-Secret-Token). Suy tu token de khoi giu them mot bi mat. */
export async function hookSecret(token: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`solsongs-watchdog:${token}`));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export const COMMANDS = [
  {command: 'tinhtrang', description: 'Mục nào đang lỗi'},
  {command: 'donloi', description: 'Đơn hỏng, đơn kẹt, email chưa gửi được'},
  {command: 'homnay', description: 'Số bài, số đơn trả tiền, chi phí hôm nay'},
  {command: 'sodu', description: 'Ví RunningHub và OpenAI còn bao nhiêu'},
  {command: 'openai', description: 'Nhập số dư OpenAI đang thấy, ví dụ /openai 12.5'},
  {command: 'napopenai', description: 'Vừa nạp thêm OpenAI, ví dụ /napopenai 50'},
  {command: 'banmoi', description: 'Đang chạy bản nào, ai deploy'},
  {command: 'khacnhau', description: 'v1 khác bản chính solsong.ai ở đâu'},
  {command: 'kiemtra', description: 'Kiểm tra lại toàn bộ ngay'},
];
