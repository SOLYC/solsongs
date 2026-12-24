/** Gui mot tin vao nhom chat. Link webhook la bi mat: khong ghi vao log ke ca khi loi. */
export async function post(webhook: string, text: string): Promise<boolean> {
  try {
    const host = new URL(webhook).hostname;
    const body = /(^|\.)discord(app)?\.com$/.test(host)
      ? {content: text.slice(0, 1900)}
      : /(^|\.)(larksuite\.com|feishu\.cn)$/.test(host)
        ? {msg_type: 'text', content: {text}}
        : {text}; // Google Chat, Slack, Mattermost, Teams, Telegram (link sendMessage?chat_id=...)
    const r = await fetch(webhook, {method: 'POST', headers: {'Content-Type': 'application/json; charset=UTF-8'}, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000)});
    await r.body?.cancel();
    if (!r.ok) console.error(`webhook ${r.status}`);
    return r.ok;
  } catch {
    console.error('webhook: khong gui duoc');
    return false;
  }
}
